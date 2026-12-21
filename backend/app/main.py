import os
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.config import settings
from app.middleware import (
    BodySizeLimitMiddleware,
    RateLimitMiddleware,
    StructuredLoggingMiddleware,
    configure_logging,
)
from app.repositories import get_repository
from app.routers import leaderboard, matches, players, stats
from app.schemas import HealthResponse

STORAGE_BACKEND = os.getenv("STORAGE_BACKEND", "sqlite").strip().lower()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    configure_logging()
    # Initialize SQLite tables only for local development (never on DynamoDB/Lambda)
    if STORAGE_BACKEND == "sqlite":
        from app.database import Base, engine

        Base.metadata.create_all(bind=engine)
    # Warm up repository selection
    get_repository()
    yield


app = FastAPI(
    title="The HandType Cricket API",
    description="Anonymous backend API for players, validated match uploads, lifetime stats, and leaderboards.",
    version="1.0.0",
    docs_url="/docs",
    redoc_url="/redoc",
    lifespan=lifespan,
)

# Middleware order: added last runs first on incoming requests
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)
app.add_middleware(BodySizeLimitMiddleware)
# Use in-memory rate limiter only for local single-process SQLite runs;
# on Lambda/DynamoDB, API Gateway throttling + DynamoDB TTL rate limits apply.
if STORAGE_BACKEND == "sqlite":
    app.add_middleware(RateLimitMiddleware)
app.add_middleware(StructuredLoggingMiddleware)


@app.exception_handler(HTTPException)
async def http_exception_handler(_request: Request, exc: HTTPException):
    return JSONResponse(
        status_code=exc.status_code,
        content={"error": True, "status_code": exc.status_code, "detail": exc.detail},
        headers=exc.headers,
    )


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(_request: Request, exc: RequestValidationError):
    return JSONResponse(
        status_code=422,
        content={
            "error": True,
            "status_code": 422,
            "detail": "Request validation failed.",
            "errors": exc.errors(),
        },
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(_request: Request, _exc: Exception):
    return JSONResponse(
        status_code=500,
        content={
            "error": True,
            "status_code": 500,
            "detail": "Internal server error.",
        },
    )


@app.get("/health", response_model=HealthResponse, tags=["operations"])
def health_check():
    return HealthResponse(status="ok", environment=settings.environment)


app.include_router(players.router)
app.include_router(matches.router)
app.include_router(stats.router)
app.include_router(leaderboard.router)
