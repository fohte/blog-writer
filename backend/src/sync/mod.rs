mod database;
mod protocol;
mod router;
mod service;

pub use router::router;
pub(crate) use service::DocumentMutationError;
pub use service::{SyncDocument, SyncError, SyncService};

#[cfg(test)]
mod tests;
