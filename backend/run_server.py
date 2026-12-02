import os

import uvicorn
from app.config import settings
from app.log_filters import access_log_config

if __name__ == "__main__":
    # Auto-reload is a development convenience: it runs a file watcher and a
    # single supervised worker. Keep it off on the server; set API_RELOAD=1
    # locally if you want the API to restart when code changes.
    reload = os.getenv("API_RELOAD", "").strip().lower() in {"1", "true", "yes"}
    print(f"Starting PMS API on http://{settings.API_HOST}:{settings.API_PORT} (reload={'on' if reload else 'off'}) ...")
    uvicorn.run(
        "app.main:app",
        host=settings.API_HOST,
        port=settings.API_PORT,
        reload=reload,
        log_level="info",
        log_config=access_log_config(),  # strips ?mt= media tokens from access logs
    )
