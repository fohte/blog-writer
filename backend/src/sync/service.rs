use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, Mutex as StdMutex, Weak},
};

use sqlx::AnyPool;
use thiserror::Error;
use tokio::sync::{Mutex, broadcast};
use yrs::{
    ClientID, Doc, OffsetKind, Options, ReadTxn, Transact, Update, updates::decoder::Decode,
};

use super::{
    database::{self, DatabaseError, DatabaseKind},
    protocol,
};
use crate::articles::ArticleCache;

#[derive(Debug, Error)]
pub enum SyncError {
    #[error(transparent)]
    Database(Box<dyn std::error::Error + Send + Sync>),
    #[error(transparent)]
    Protocol(#[from] yrs::sync::protocol::Error),
    #[error(transparent)]
    UpdateDecode(#[from] yrs::encoding::read::Error),
    #[error(transparent)]
    Update(#[from] yrs::error::UpdateError),
}

impl From<DatabaseError> for SyncError {
    fn from(error: DatabaseError) -> Self {
        Self::Database(Box::new(error))
    }
}

#[derive(Clone)]
pub struct SyncService {
    inner: Arc<SyncServiceInner>,
}

struct SyncServiceInner {
    pool: AnyPool,
    kind: DatabaseKind,
    documents: Mutex<HashMap<String, Arc<DocumentSlot>>>,
    article_cache: Mutex<ArticleCache>,
}

struct DocumentSlot {
    document: StdMutex<Weak<DocumentInner>>,
    load_lock: Mutex<()>,
}

impl Default for DocumentSlot {
    fn default() -> Self {
        Self {
            document: StdMutex::new(Weak::new()),
            load_lock: Mutex::new(()),
        }
    }
}

#[derive(Clone)]
pub struct SyncDocument {
    inner: Arc<DocumentInner>,
}

struct DocumentInner {
    id: String,
    pool: AnyPool,
    kind: DatabaseKind,
    state: Mutex<protocol::DocumentState>,
    update_subscribers: broadcast::Sender<Vec<u8>>,
    protocol_subscribers: broadcast::Sender<Vec<u8>>,
}

impl SyncService {
    pub fn new(pool: AnyPool) -> Result<Self, SyncError> {
        let kind = DatabaseKind::from_pool(&pool)?;
        Ok(Self {
            inner: Arc::new(SyncServiceInner {
                pool,
                kind,
                documents: Mutex::new(HashMap::new()),
                article_cache: Mutex::default(),
            }),
        })
    }

    pub async fn open_document(
        &self,
        doc_id: impl Into<String>,
    ) -> Result<SyncDocument, SyncError> {
        let doc_id = doc_id.into();
        let slot = {
            let mut documents = self.inner.documents.lock().await;
            documents.retain(|_, slot| {
                let has_document = slot
                    .document
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner)
                    .strong_count()
                    > 0;
                has_document || Arc::strong_count(slot) > 1
            });
            documents
                .entry(doc_id.clone())
                .or_insert_with(|| Arc::new(DocumentSlot::default()))
                .clone()
        };
        let _load_guard = slot.load_lock.lock().await;
        if let Some(inner) = slot
            .document
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .upgrade()
        {
            return Ok(SyncDocument { inner });
        }

        let doc = database::load_and_compact(&self.inner.pool, self.inner.kind, &doc_id).await?;
        let (update_subscribers, _) = broadcast::channel(128);
        let (protocol_subscribers, _) = broadcast::channel(128);
        let inner = Arc::new(DocumentInner {
            id: doc_id.clone(),
            pool: self.inner.pool.clone(),
            kind: self.inner.kind,
            state: Mutex::new(protocol::DocumentState::new(doc)),
            update_subscribers,
            protocol_subscribers,
        });
        *slot
            .document
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = Arc::downgrade(&inner);

        Ok(SyncDocument { inner })
    }

    pub(crate) fn article_cache(&self) -> &Mutex<ArticleCache> {
        &self.inner.article_cache
    }

    /// Reads the stored document without opening or compacting it.
    pub(crate) async fn read_document(&self, doc_id: &str) -> Result<(Doc, i64), SyncError> {
        Ok(database::load(&self.inner.pool, self.inner.kind, doc_id).await?)
    }

    pub(crate) async fn latest_update_ids(&self) -> Result<HashMap<String, i64>, SyncError> {
        Ok(database::latest_update_ids(&self.inner.pool).await?)
    }

    pub(crate) async fn mutate_documents<F, T, E>(
        &self,
        mut document_specs: Vec<(String, OffsetKind)>,
        edit: F,
    ) -> Result<T, DocumentMutationError<E>>
    where
        F: FnOnce(&[(String, Doc)]) -> Result<T, E>,
    {
        document_specs.sort_by(|left, right| left.0.cmp(&right.0));
        document_specs.dedup_by(|left, right| left.0 == right.0);

        let mut documents = Vec::with_capacity(document_specs.len());
        for (id, _) in &document_specs {
            documents.push(
                self.open_document(id.clone())
                    .await
                    .map_err(DocumentMutationError::Sync)?,
            );
        }

        let mut states = Vec::with_capacity(documents.len());
        for document in &documents {
            states.push(document.inner.state.lock().await);
        }

        let mut working_docs = Vec::with_capacity(states.len());
        let mut state_vectors = Vec::with_capacity(states.len());
        for (state, (id, offset_kind)) in states.iter().zip(&document_specs) {
            let source_transaction = state.doc().transact();
            let state_vector = source_transaction.state_vector();
            let update = source_transaction.encode_state_as_update_v1(&yrs::StateVector::default());
            drop(source_transaction);

            let working_doc = Doc::with_options(Options {
                client_id: Doc::new().client_id(),
                offset_kind: *offset_kind,
                ..Options::default()
            });
            if !update.is_empty() {
                working_doc
                    .transact_mut()
                    .apply_update(
                        Update::decode_v1(&update)
                            .map_err(SyncError::from)
                            .map_err(DocumentMutationError::Sync)?,
                    )
                    .map_err(SyncError::from)
                    .map_err(DocumentMutationError::Sync)?;
            }
            working_docs.push((id.clone(), working_doc));
            state_vectors.push(state_vector);
        }

        let value = edit(&working_docs).map_err(DocumentMutationError::Mutation)?;
        let mut updates = Vec::with_capacity(working_docs.len());
        for (index, ((id, doc), state_vector)) in
            working_docs.iter().zip(&state_vectors).enumerate()
        {
            let update = doc.transact().encode_diff_v1(state_vector);
            if update.is_empty() {
                continue;
            }
            let decoded = Update::decode_v1(&update)
                .map_err(SyncError::from)
                .map_err(DocumentMutationError::Sync)?;
            if states[index].has_new_information(&decoded) {
                updates.push((index, id.clone(), update, decoded));
            }
        }
        if updates.is_empty() {
            return Ok(value);
        }

        let database_updates = updates
            .iter()
            .map(|(_, id, update, _)| (id.as_str(), update.as_slice()))
            .collect::<Vec<_>>();
        database::append_updates(&self.inner.pool, self.inner.kind, &database_updates)
            .await
            .map_err(SyncError::from)
            .map_err(DocumentMutationError::Sync)?;

        for (index, _, update, decoded) in updates {
            let (result, partial_update) = states[index].apply_update(decoded);
            if let Err(error) = result {
                if let Some(partial_update) = partial_update {
                    documents[index].publish_update(&partial_update);
                }
                return Err(DocumentMutationError::Sync(error.into()));
            }
            documents[index].publish_update(&update);
        }
        Ok(value)
    }
}

pub(crate) enum DocumentMutationError<E> {
    Mutation(E),
    Sync(SyncError),
}

impl SyncDocument {
    pub async fn encode_state(&self) -> Vec<u8> {
        let state = self.inner.state.lock().await;
        protocol::encode_state(&state)
    }

    pub fn subscribe_updates(&self) -> broadcast::Receiver<Vec<u8>> {
        self.inner.update_subscribers.subscribe()
    }

    pub(super) fn subscribe_protocol(&self) -> broadcast::Receiver<Vec<u8>> {
        self.inner.protocol_subscribers.subscribe()
    }

    pub async fn apply_update(&self, update: &[u8]) -> Result<(), SyncError> {
        let update_value = Update::decode_v1(update)?;
        let mut state = self.inner.state.lock().await;
        if !state.has_new_information(&update_value) {
            return Ok(());
        }
        database::append_update(&self.inner.pool, self.inner.kind, &self.inner.id, update).await?;
        let (result, partial_update) = state.apply_update(update_value);
        match result {
            Ok(()) => {
                self.publish_update(update);
                self.migrate_memos_after_update(&mut state).await?;
                Ok(())
            }
            Err(error) => {
                if let Some(update) = partial_update {
                    self.publish_update(&update);
                }
                Err(error.into())
            }
        }
    }

    async fn migrate_memos_after_update(
        &self,
        state: &mut protocol::DocumentState,
    ) -> Result<(), SyncError> {
        if !database::has_unmigrated_memos(state.doc()) {
            return Ok(());
        }
        let state_vector = state.doc().transact().state_vector();
        let state_update = protocol::encode_state(state);
        let migration_doc = Doc::with_options(Options {
            client_id: Doc::new().client_id(),
            offset_kind: state.doc().offset_kind(),
            ..Options::default()
        });
        migration_doc
            .transact_mut()
            .apply_update(Update::decode_v1(&state_update)?)?;
        database::migrate_memos(&migration_doc);
        let migration_update = migration_doc.transact().encode_diff_v1(&state_vector);
        if migration_update.is_empty() {
            return Ok(());
        }

        database::append_update(
            &self.inner.pool,
            self.inner.kind,
            &self.inner.id,
            &migration_update,
        )
        .await?;
        let update = Update::decode_v1(&migration_update)?;
        let (result, partial_update) = state.apply_update(update);
        match result {
            Ok(()) => {
                self.publish_update(&migration_update);
                Ok(())
            }
            Err(error) => {
                if let Some(update) = partial_update {
                    self.publish_update(&update);
                }
                Err(error.into())
            }
        }
    }

    fn publish_update(&self, update: &[u8]) {
        let _ = self.inner.update_subscribers.send(update.to_vec());
        let message = protocol::encode_sync_update(update);
        let _ = self.inner.protocol_subscribers.send(message);
    }

    pub(super) async fn start_protocol(&self) -> Result<Vec<Vec<u8>>, SyncError> {
        let state = self.inner.state.lock().await;
        protocol::start(&state).map_err(Into::into)
    }

    pub(super) async fn handle_protocol_frame(
        &self,
        data: &[u8],
        awareness_clients: &mut HashSet<ClientID>,
    ) -> Result<Vec<Vec<u8>>, SyncError> {
        let messages = protocol::decode_messages(data)?;
        let mut responses = Vec::new();
        for message in messages {
            match message {
                yrs::sync::Message::Sync(yrs::sync::SyncMessage::SyncStep2(update))
                | yrs::sync::Message::Sync(yrs::sync::SyncMessage::Update(update)) => {
                    self.apply_update(&update).await?;
                }
                yrs::sync::Message::Awareness(update) => {
                    for (client_id, entry) in &update.clients {
                        if entry.json.as_ref() == "null" {
                            awareness_clients.remove(client_id);
                        } else {
                            awareness_clients.insert(*client_id);
                        }
                    }
                    let response = {
                        let mut state = self.inner.state.lock().await;
                        protocol::handle_message(
                            &mut state,
                            yrs::sync::Message::Awareness(update.clone()),
                        )?
                    };
                    let frame = protocol::encode_message(&yrs::sync::Message::Awareness(update));
                    let _ = self.inner.protocol_subscribers.send(frame);
                    if let Some(response) = response {
                        responses.push(protocol::encode_message(&response));
                    }
                }
                message => {
                    let response = {
                        let mut state = self.inner.state.lock().await;
                        protocol::handle_message(&mut state, message)?
                    };
                    if let Some(response) = response {
                        responses.push(protocol::encode_message(&response));
                    }
                }
            }
        }
        Ok(responses)
    }

    pub(super) async fn remove_awareness_clients(&self, client_ids: HashSet<ClientID>) {
        if client_ids.is_empty() {
            return;
        }
        let mut state = self.inner.state.lock().await;
        for client_id in &client_ids {
            state.remove_awareness_client(*client_id);
        }
        match state.awareness_update(client_ids) {
            Ok(update) => {
                let frame = protocol::encode_message(&yrs::sync::Message::Awareness(update));
                let _ = self.inner.protocol_subscribers.send(frame);
            }
            Err(error) => tracing::warn!(%error, "failed to publish awareness disconnect"),
        }
    }
}
