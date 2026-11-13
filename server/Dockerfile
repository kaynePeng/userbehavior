FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app

COPY requirements.txt ./
RUN pip install -r requirements.txt

COPY app ./app
# 鉴权配置（auth.yml / trusted_tokens.yml）；可用 -v ./config:/app/config 覆盖
COPY config ./config

EXPOSE 8000

# 单 worker：DuckDB 单进程写入，靠 async 并发而不是多进程
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
