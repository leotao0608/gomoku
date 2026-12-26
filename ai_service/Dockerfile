# The AI service as a Docker image (stage 3, milestone 7b). Build from the gomoku folder:
#   docker build -f ai_service/Dockerfile -t gomoku-ai .                       the service
#   docker build -f ai_service/Dockerfile --target test -t gomoku-ai-test .    the same + its tests
# Run:
#   docker run --rm -p 8000:8000 gomoku-ai          then http://127.0.0.1:8000/docs
#   docker run --rm gomoku-ai-test                  runs the tests inside Linux
#
# Three stages share the first one: "base" (Python + packages + code + model), "test" (base + the test
# packages) and "server" (base + a normal user + the start command). The LAST stage is what a plain
# `docker build` makes, so that's the server.

# ---------- base ----------
FROM python:3.13-slim AS base

# no .pyc files, print logs right away (not buffered), no pip download cache inside the image
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

# packages BEFORE the code: each step is a cached layer, so changing app.py later doesn't reinstall torch
COPY ai_service/requirements.txt ai_service/requirements-test.txt ai_service/
RUN pip install -r ai_service/requirements.txt --extra-index-url https://download.pytorch.org/whl/cpu

COPY cnn/ cnn/
COPY ai_service/ ai_service/
# the networks of cnn/config.py SERVE_MODELS (medium, hard)
COPY models/run1.pt models/run1.pt
COPY models/selfplay/best_r004.pt models/selfplay/best_r004.pt

# ---------- test: docker build --target test ----------
FROM base AS test
RUN pip install -r ai_service/requirements-test.txt --extra-index-url https://download.pytorch.org/whl/cpu
CMD ["python", "-m", "pytest", "-p", "no:cacheprovider", "ai_service/tests", "cnn/tests/test_export_model.py"]

# ---------- server (the default) ----------
FROM base AS server

# don't run as root: if someone found a hole in the service, they'd get an ordinary user's rights
RUN useradd --create-home --shell /usr/sbin/nologin app
USER app

EXPOSE 8000

# Docker asks "are you alive?" every 30 s; 3 failures in a row -> the container is marked unhealthy.
# (slim images have no curl, so Python asks /health itself)
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=4)"

# 0.0.0.0 = accept connections from outside the container (other containers, or -p from the laptop);
# 127.0.0.1 would only accept them from inside it
CMD ["uvicorn", "ai_service.app:app", "--host", "0.0.0.0", "--port", "8000"]
