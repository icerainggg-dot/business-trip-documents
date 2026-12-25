FROM python:3.12.16-slim-trixie

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /srv

# 라이브러리를 먼저 설치하면 코드만 고쳤을 때 이 단계를 다시 하지 않는다.
COPY server/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY lib ./lib
COPY index.html admin.html ./
COPY css ./css
COPY js ./js
COPY server/__init__.py server/main.py ./server/

USER nobody
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8080/healthz', timeout=3)"]
CMD ["uvicorn", "server.main:app", "--host", "0.0.0.0", "--port", "8080"]
