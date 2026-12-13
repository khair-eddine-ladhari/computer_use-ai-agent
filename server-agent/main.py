
import os
import secrets

from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException, Depends

load_dotenv()

from api.routes.agent import router as agent_router


app = FastAPI()


# ==========================================
# INTERNAL API AUTHENTICATION
# ==========================================

def verify_internal_token(
    x_agent_token: str | None = Header(default=None),
):
    expected_token = os.getenv("AGENT_INTERNAL_TOKEN")

    # Fail closed if authentication is not configured.
    if not expected_token:
        raise HTTPException(
            status_code=503,
            detail="Internal authentication unavailable",
        )

    if not x_agent_token:
        raise HTTPException(
            status_code=401,
            detail="Unauthorized",
        )

    if not secrets.compare_digest(
        x_agent_token.encode("utf-8"),
        expected_token.encode("utf-8"),
    ):
        raise HTTPException(
            status_code=401,
            detail="Unauthorized",
        )


# ==========================================
# PROTECTED AGENT ROUTES
# ==========================================

app.include_router(
    agent_router,
    prefix="/api/agent",
    dependencies=[Depends(verify_internal_token)],
)


# ==========================================
# PUBLIC HEALTH CHECK
# ==========================================

@app.get("/health")
def health_check():
    return {"status": "ok"}
