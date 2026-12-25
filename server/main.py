"""출장비 증빙서류 사이트 (Python 3.12, FastAPI).

화면 파일(index.html, admin.html, css, js, lib)을 내보내고, 화면의 AI 요청에 API 키를 붙여 vLLM에 넘긴다.
"""

import json
import logging
import mimetypes
import os
from contextlib import asynccontextmanager
from pathlib import Path

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

ROOT = Path(__file__).resolve().parent.parent
# 관리 화면에서 만든 배포 파일. 이미지에 넣지 않고 밖의 폴더에 두어, 바꿔도 다시 빌드하지 않는다.
RULES_FILE = Path(os.getenv("RULES_FILE", ROOT / "data" / "rules-data.json"))

VLLM_URL = os.getenv("VLLM_URL", "http://vllm:8000")
VLLM_API_KEY = os.getenv("VLLM_API_KEY", "")
VLLM_MODEL = os.getenv("VLLM_MODEL", "qwen3-4b")
SITE_NAME = os.getenv("SITE_NAME", "내부망 AI 플랫폼")
# 플랫폼 안에서 기준자료 관리 화면을 여는 주소. 이 사이트를 따로 열 때는 admin.html이다.
ADMIN_URL = os.getenv("ADMIN_URL", "admin.html")
# 관리 화면에 안내할, 배포 파일을 넣는 폴더 이름
RULES_DIR_LABEL = os.getenv("RULES_DIR_LABEL", "data")

log = logging.getLogger("uvicorn.error")

# 브라우저가 글자 인식 엔진을 실행하려면 형식이 맞아야 한다. slim 이미지에 없을 수 있어 직접 적는다.
mimetypes.add_type("application/wasm", ".wasm")
mimetypes.add_type("text/javascript", ".mjs")
mimetypes.add_type("application/octet-stream", ".onnx")


@asynccontextmanager
async def lifespan(app: FastAPI):
    async with httpx.AsyncClient(trust_env=False) as client:
        app.state.http = client
        yield


# FastAPI 기본 문서 화면(/docs)은 인터넷 CDN을 쓰므로 폐쇄망에 맞춰 끈다.
app = FastAPI(title="출장비 증빙서류", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


@app.middleware("http")
async def no_cache(request: Request, call_next):
    """업데이트한 뒤 브라우저가 옛 파일을 쓰지 않도록 매번 서버에 확인하게 한다."""
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-cache"
    return response


@app.get("/healthz")
async def healthz():
    return {"status": "ok"}


@app.get("/js/host.js")
async def host_js():
    """화면에 AI 주소와 모델을 알려 준다. API 키는 넣지 않는다. 아래 mount보다 먼저 등록해야 한다."""
    host = {
        "name": SITE_NAME,
        # 플랫폼이 이 사이트를 다른 경로 아래에 두어도 되도록 상대 주소로 적는다.
        "baseUrl": "api/llm/v1",
        "model": VLLM_MODEL,
        # 지시문과 답변을 합쳐 4096토큰 안에 들어가는 길이. 넘으면 화면이 줄여서 다시 묻는다.
        "maxTextChars": 1600,
        "maxContextChars": 2800,
        "adminUrl": ADMIN_URL,
        "rulesDir": RULES_DIR_LABEL,
    }
    return Response(f"window.BTD_HOST = {json.dumps(host, ensure_ascii=False)};", media_type="text/javascript")


@app.get("/rules/rules-data.json")
async def rules_data():
    if not RULES_FILE.is_file():
        raise HTTPException(404, "배포한 기준자료가 없습니다.")
    return FileResponse(RULES_FILE, media_type="application/json")


def is_too_long(detail: str) -> bool:
    """vLLM 0.35.0은 토큰 한도를 넘었을 때 상황에 따라 다른 문구를 돌려준다."""
    return "context length" in detail or "maximum model length" in detail


@app.get("/api/llm/v1/models")
async def llm_models():
    return {"object": "list", "data": [{"id": VLLM_MODEL, "object": "model"}]}


class ChatRequest(BaseModel):
    """화면이 보내는 요청. 여기 적지 않은 항목은 vLLM에 넘기지 않는다."""

    messages: list[dict]
    temperature: float = 0
    response_format: dict | None = None


@app.post("/api/llm/v1/chat/completions")
async def llm_chat(body: ChatRequest, request: Request):
    """API 키를 붙여 vLLM에 넘긴다. 키는 브라우저로 나가지 않는다."""
    payload = {
        "model": VLLM_MODEL,
        "messages": body.messages,
        "temperature": body.temperature,
        # 정해진 JSON만 받으면 되므로 생각 모드를 끈다. max_tokens를 비우면 한도까지 남은 만큼 쓴다.
        "chat_template_kwargs": {"enable_thinking": False},
    }
    if body.response_format:
        payload["response_format"] = body.response_format
    try:
        r = await request.app.state.http.post(
            f"{VLLM_URL}/v1/chat/completions",
            headers={"Authorization": f"Bearer {VLLM_API_KEY}"} if VLLM_API_KEY else {},
            json=payload,
            timeout=httpx.Timeout(280, connect=5),
        )
    except httpx.TimeoutException:
        raise HTTPException(504, "모델의 답변이 너무 오래 걸립니다.")
    except httpx.HTTPError:
        raise HTTPException(502, "모델 서버에 연결하지 못했습니다. vLLM이 켜져 있는지 확인하세요.")
    if r.status_code != 200:
        log.warning("vLLM 오류 %s: %s", r.status_code, r.text[:500])
        if is_too_long(r.text):
            raise HTTPException(413, "글이 모델의 한도보다 깁니다.")
        raise HTTPException(502, f"모델 서버가 오류 {r.status_code}을(를) 돌려줬습니다. 사이트 로그를 확인하세요.")
    return Response(r.content, media_type="application/json")


# 화면에 필요한 것만 내보낸다. 서버 코드와 data 폴더는 주소로 열 수 없다.
for name in ("css", "js", "lib"):
    app.mount(f"/{name}", StaticFiles(directory=ROOT / name), name=name)


@app.get("/")
@app.get("/index.html")
async def index():
    return FileResponse(ROOT / "index.html")


@app.api_route("/admin.html", methods=["GET", "HEAD"])
async def admin():
    return FileResponse(ROOT / "admin.html")
