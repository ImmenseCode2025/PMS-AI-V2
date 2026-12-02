import uvicorn

from app.config import settings
from app.log_filters import access_log_config


if __name__ == "__main__":
    print(f"Starting isolated camera and AI service on http://{settings.CAMERA_AI_HOST}:{settings.CAMERA_AI_PORT} ...")
    uvicorn.run(
        "app.processing_server:app",
        host=settings.CAMERA_AI_HOST,
        port=settings.CAMERA_AI_PORT,
        reload=False,
        log_level="info",
        log_config=access_log_config(),  # strips ?mt= media tokens from access logs
    )
