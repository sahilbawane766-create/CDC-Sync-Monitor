from __future__ import annotations

import os
from contextlib import asynccontextmanager
from fastapi import FastAPI, HTTPException
from sqlalchemy import create_engine, text

SOURCE_DATABASE_URL = os.environ.get("SOURCE_DATABASE_URL", "")
REPLICA_DATABASE_URL = os.environ.get("REPLICA_DATABASE_URL", "")


def get_engines():
    if not SOURCE_DATABASE_URL or not REPLICA_DATABASE_URL:
        return None, None
    return (
        create_engine(SOURCE_DATABASE_URL, pool_pre_ping=True),
        create_engine(REPLICA_DATABASE_URL, pool_pre_ping=True),
    )


@asynccontextmanager
async def lifespan(app: FastAPI):
    source_engine, replica_engine = get_engines()
    app.state.source_engine = source_engine
    app.state.replica_engine = replica_engine
    yield
    if source_engine:
        source_engine.dispose()
    if replica_engine:
        replica_engine.dispose()


app = FastAPI(title="CDC Sync Monitor API", version="1.0.0", lifespan=lifespan)


@app.get("/api/health")
def health():
    source_engine = app.state.source_engine
    replica_engine = app.state.replica_engine
    if not source_engine or not replica_engine:
        raise HTTPException(status_code=503, detail="Database URLs not configured")
    with source_engine.connect() as s_conn, replica_engine.connect() as r_conn:
        s_conn.execute(text("SELECT 1"))
        r_conn.execute(text("SELECT 1"))
    return {"ok": True, "source": "connected", "replica": "connected"}
