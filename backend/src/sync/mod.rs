mod database;
mod protocol;
mod router;
mod service;
#[cfg(test)]
pub(crate) mod test_support;

pub use router::router;
pub(crate) use service::DocumentMutationError;
pub use service::{SyncDocument, SyncError, SyncService};

#[cfg(test)]
mod tests;
