from collections.abc import Awaitable, Callable

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import JSONResponse

from backup import router as backup_router
from clocks import router as clocks_router
from commands import router as commands_router
from daily_timers import router as daily_router
from diary import router as diary_router
from library import router as library_router
from media import router as media_router
from search import router as search_router
from storage import db

app = FastAPI(title="Local Study", docs_url=None, redoc_url=None)
ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173",
           "http://localhost:8000", "http://127.0.0.1:8000"]
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1"])
app.add_middleware(
    CORSMiddleware,
    allow_origins=ORIGINS,
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["Content-Type"],
)


@app.middleware("http")
async def local_writes(request: Request, call_next: Callable[[Request], Awaitable[Response]]) -> Response:
    origin = request.headers.get("origin")
    if request.method not in {"GET", "HEAD", "OPTIONS"} and origin and origin not in ORIGINS:
        return JSONResponse({"detail": "Local origin required"}, status_code=403)
    return await call_next(request)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "storage": type(db.storage).__name__}


app.include_router(library_router)
app.include_router(media_router)
app.include_router(clocks_router)
app.include_router(search_router)
app.include_router(backup_router)


app.include_router(commands_router)

app.include_router(diary_router)

app.include_router(daily_router)
