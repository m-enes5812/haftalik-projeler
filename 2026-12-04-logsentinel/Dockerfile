# syntax=docker/dockerfile:1

# 1. aşama: bağımlılıkları ve paketi uv ile sanal ortama kur
FROM python:3.12-slim AS build
COPY --from=ghcr.io/astral-sh/uv:0.9 /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never
WORKDIR /app

# Önce yalnızca kilit dosyası: kaynak değişince bağımlılık katmanı yeniden kurulmaz.
COPY pyproject.toml uv.lock README.md ./
RUN uv sync --frozen --no-dev --no-install-project

COPY src ./src
RUN uv sync --frozen --no-dev --no-editable

# 2. aşama: yalnızca sanal ortamı taşıyan küçük çalışma imajı
FROM python:3.12-slim
RUN useradd --create-home --uid 10001 sentinel
# Sanal ortamdaki betik shebang'leri /app/.venv yolunu gösterir; aynı yola kopyalanır.
COPY --from=build /app/.venv /app/.venv
ENV PATH="/app/.venv/bin:${PATH}" \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1
WORKDIR /work
USER sentinel

ENTRYPOINT ["logsentinel"]
CMD ["--help"]
