use std::{error::Error, ffi::OsString, process::ExitCode};

use backend::{config::Config, db, dump_openapi, init_tracing, serve};
use fohte_service_kit::sentry;

fn main() -> ExitCode {
    let args: Vec<OsString> = std::env::args_os().skip(1).collect();
    if args.as_slice() == ["--dump-openapi"] {
        return match dump_openapi() {
            Ok(openapi) => {
                println!("{openapi}");
                ExitCode::SUCCESS
            }
            Err(error) => {
                eprintln!("failed to dump OpenAPI: {error}");
                ExitCode::FAILURE
            }
        };
    }

    let _sentry_guard = match sentry::init_from_env() {
        Ok(guard) => guard,
        Err(error) => {
            eprintln!("failed to initialize Sentry: {error}");
            return ExitCode::FAILURE;
        }
    };
    if let Err(error) = init_tracing() {
        eprintln!("failed to initialize tracing: {error}");
        return ExitCode::FAILURE;
    }

    let runtime = match tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
    {
        Ok(runtime) => runtime,
        Err(error) => {
            tracing::error!(error = %error, "failed to start Tokio runtime");
            return ExitCode::FAILURE;
        }
    };

    match runtime.block_on(run(args)) {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            tracing::error!(error = %error, "backend stopped with an error");
            ExitCode::FAILURE
        }
    }
}

async fn run(args: Vec<OsString>) -> Result<(), Box<dyn Error + Send + Sync>> {
    if args.as_slice() == ["--migrate-only"] {
        let config = Config::from_env()?;
        db::initialize(config.database_url.as_deref()).await?;
        return Ok(());
    }
    if !args.is_empty() {
        return Err("unsupported command line argument".into());
    }

    serve(Config::from_env()?).await
}
