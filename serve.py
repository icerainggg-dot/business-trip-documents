# 출장비 증빙서류 취합 페이지용 로컬 웹서버 (Mac·Linux: python3 serve.py)
# 이 PC에서만 접속 가능 (127.0.0.1). 같은 네트워크의 다른 PC에서는 열리지 않는다.
# python -m http.server 와 같지만, 브라우저가 매번 최신 파일인지 확인하도록 Cache-Control: no-cache 를 붙인다.
# (바뀌지 않은 파일은 304 응답으로 바로 끝나므로 느려지지 않음)
#
# 내장 AI: llm/bin/llama-server (또는 PATH의 llama-server)와 llm/models/*.gguf 가 있으면 함께 실행한다.
# 상태는 llm/runtime.json 에 기록 → 페이지가 읽고 자동으로 연결 (Windows의 llm/run-llm.ps1 과 같은 동작)
import http.server
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import threading
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
LLM_DIR = os.path.join(HERE, 'llm')
RUNTIME = os.path.join(LLM_DIR, 'runtime.json')


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        '.wasm': 'application/wasm',
        '.js': 'text/javascript',
        '.mjs': 'text/javascript',
        '.onnx': 'application/octet-stream',
        '.gz': 'application/octet-stream',
    }

    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()


# ───────────── 내장 AI (llama.cpp) ─────────────
# 실행할 때마다 만드는 임의 API 키 (다른 웹사이트가 이 AI를 쓰지 못하게). 다시 쓸 때를 위해 llm/session.key 에도 둔다
KEY_FILE = os.path.join(LLM_DIR, 'session.key')
api_key = ''


def write_runtime(status, port, model, vision, msg):
    with open(RUNTIME, 'w', encoding='utf-8') as f:
        json.dump({'status': status, 'baseUrl': f'http://localhost:{port}/v1', 'model': model, 'apiKey': api_key,
                   'vision': vision, 'message': msg, 'time': time.strftime('%Y-%m-%dT%H:%M:%S')}, f, ensure_ascii=False)


def healthy(port):
    try:
        req = urllib.request.Request(f'http://127.0.0.1:{port}/health', headers={'Authorization': f'Bearer {api_key}'})
        with urllib.request.urlopen(req, timeout=3) as r:
            return r.status == 200
    except Exception:
        return False


def start_llm(port, ctx=16384):
    global api_key
    try:
        os.remove(RUNTIME)
    except OSError:
        pass
    exe = None
    for name in ('llama-server', 'llama-server.exe'):
        p = os.path.join(LLM_DIR, 'bin', name)
        if os.path.isfile(p):
            exe = p
    exe = exe or shutil.which('llama-server')
    mdir = os.path.join(LLM_DIR, 'models')
    ggufs = sorted(f for f in os.listdir(mdir) if f.lower().endswith('.gguf')) if os.path.isdir(mdir) else []
    # 모델이 여러 개면 4비트 양자화(Q4_K_M 등)를 먼저 쓴다
    models = sorted((f for f in ggufs if not f.lower().startswith('mmproj')), key=lambda f: (not re.search(r'[-_.]I?Q4_', f, re.I), f))
    projs = [f for f in ggufs if f.lower().startswith('mmproj')]
    if not exe or not models:
        print('[AI] 내장 AI가 없습니다 (llm/bin/llama-server, llm/models/*.gguf). AI 없이도 사용할 수 있습니다.')
        return None
    alias = re.sub(r'-0+1-of-\d+$', '', os.path.splitext(models[0])[0]).lower()
    vision = bool(projs)
    if os.path.isfile(KEY_FILE):
        api_key = open(KEY_FILE, encoding='utf-8').read().strip()
    if healthy(port):
        write_runtime('ready', port, alias, vision, '이미 실행 중인 내장 AI에 연결')
        print(f'[AI] 이미 실행 중인 내장 AI를 사용합니다 (포트 {port})')
        return None
    api_key = secrets.token_hex(24)
    with open(KEY_FILE, 'w', encoding='utf-8') as f:
        f.write(api_key)
    extra = []
    opt = os.path.join(LLM_DIR, 'options.txt')
    if os.path.isfile(opt):
        extra = open(opt, encoding='utf-8').read().split()
    base = [exe, '-m', os.path.join(mdir, models[0]), '--alias', alias, '--host', '127.0.0.1', '--port', str(port),
            '-c', str(ctx), '-np', '1', '--jinja', '--api-key', api_key] + extra
    if projs:
        base += ['--mmproj', os.path.join(mdir, projs[0])]
    tries = [('GPU', [])] + ([] if ('-ngl' in extra or '--n-gpu-layers' in extra) else [('CPU', ['-ngl', '0'])])
    holder = {}

    def run():
        write_runtime('loading', port, alias, vision, 'AI 모델을 불러오는 중')
        print(f'[AI] 내장 AI({models[0]})를 불러오는 중입니다…')
        for label, gpu in tries:
            log = open(os.path.join(LLM_DIR, 'server.log'), 'w', encoding='utf-8', errors='replace')
            p = subprocess.Popen(base + gpu, stdout=log, stderr=subprocess.STDOUT)
            holder['p'] = p
            for _ in range(600):
                time.sleep(0.5)
                if p.poll() is not None:
                    break
                if healthy(port):
                    write_runtime('ready', port, alias, vision, f'실행 중 ({label})')
                    print(f'[AI] 내장 AI 준비 완료 ({label}, http://localhost:{port})')
                    p.wait()
                    write_runtime('failed', port, alias, vision, f'AI 서버가 종료되었습니다 (코드 {p.returncode}). llm/server.log 를 확인하세요.')
                    return
            if p.poll() is None:
                p.kill()
            print(f'[AI] {label}로 시작하지 못했습니다.')
        write_runtime('failed', port, alias, vision, 'AI 서버를 시작하지 못했습니다. llm/server.log 를 확인하세요.')

    threading.Thread(target=run, daemon=True).start()
    return holder


if __name__ == '__main__':
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
    llm_port = int(sys.argv[2]) if len(sys.argv) > 2 else 8081
    os.chdir(HERE)
    llm = start_llm(llm_port)
    print(f'http://localhost:{port}/ 에서 서비스 중')
    try:
        http.server.ThreadingHTTPServer(('127.0.0.1', port), Handler).serve_forever()
    finally:
        if llm and llm.get('p') and llm['p'].poll() is None:
            llm['p'].terminate()
