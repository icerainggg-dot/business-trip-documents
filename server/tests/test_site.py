"""vLLM 없이 가짜 응답으로 사이트를 시험한다: python -m pytest server"""

import json

import httpx
import pytest
from fastapi.testclient import TestClient

from server import main


@pytest.fixture
def client():
    with TestClient(main.app) as c:
        yield c


def fake(handler):
    main.app.state.http = httpx.AsyncClient(transport=httpx.MockTransport(handler))


def test_pages_and_files(client):
    assert client.get("/healthz").json() == {"status": "ok"}
    # 기준자료 등록은 관리 화면에만 있다.
    assert "data-doc" not in client.get("/").text and "data-doc" not in client.get("/index.html").text
    assert "data-doc" in client.get("/admin.html").text and client.head("/admin.html").status_code == 200
    types = {
        "/lib/tesseract/core/tesseract-core-simd-lstm.wasm": "application/wasm",
        "/lib/onnxruntime/ort-wasm-simd-threaded.mjs": "text/javascript",
    }
    for path, kind in types.items():
        r = client.get(path)
        assert r.headers["content-type"].startswith(kind) and r.headers["cache-control"] == "no-cache"
    for hidden in ("/server/main.py", "/data/rules-data.json", "/Dockerfile", "/.git/config", "/js/../server/main.py"):
        assert client.get(hidden).status_code == 404


def test_host_js(client, monkeypatch):
    monkeypatch.setattr(main, "VLLM_API_KEY", "secret-key")
    text = client.get("/js/host.js").text
    host = json.loads(text.removeprefix("window.BTD_HOST = ").removesuffix(";"))
    assert host["baseUrl"] == "api/llm/v1" and host["model"] == main.VLLM_MODEL and "secret-key" not in text


def test_rules(client, tmp_path, monkeypatch):
    monkeypatch.setattr(main, "RULES_FILE", tmp_path / "rules-data.json")
    assert client.get("/rules/rules-data.json").status_code == 404
    (tmp_path / "rules-data.json").write_text('{"type": "btd-rules"}')
    assert client.get("/rules/rules-data.json").json() == {"type": "btd-rules"}


def test_llm_chat(client, monkeypatch):
    monkeypatch.setattr(main, "VLLM_API_KEY", "secret-key")
    seen = {}

    def handler(req):
        seen.update(json.loads(req.content), auth=req.headers["authorization"])
        return httpx.Response(200, json={"choices": [{"message": {"content": "{}"}}]})

    fake(handler)
    url = "/api/llm/v1/chat/completions"
    body = {"model": "other", "max_tokens": 2048, "messages": [{"role": "user", "content": "x"}],
            "response_format": {"type": "json_object"}}
    assert client.post(url, json=body).json()["choices"][0]["message"]["content"] == "{}"
    assert seen["model"] == main.VLLM_MODEL and seen["auth"] == "Bearer secret-key"
    assert "max_tokens" not in seen and seen["chat_template_kwargs"] == {"enable_thinking": False}

    for detail in ("maximum context length is 4096", "longer than the maximum model length of 4096"):
        fake(lambda req, d=detail: httpx.Response(400, text=d))
        assert client.post(url, json=body).status_code == 413
    fake(lambda req: httpx.Response(500, text="bad"))
    assert client.post(url, json=body).status_code == 502

    def down(req):
        raise httpx.ConnectError("down")

    fake(down)
    assert client.post(url, json=body).status_code == 502
