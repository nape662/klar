FROM python:3.12-slim AS content
WORKDIR /klar
RUN pip install --no-cache-dir pyyaml spylls
COPY pipeline/ pipeline/
COPY content/ content/
RUN python pipeline/build.py

FROM node:24-slim AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci --no-audit --no-fund
COPY web/ ./
COPY --from=content /klar/content/build/content.json /content/build/
RUN npm test && npm run build

FROM python:3.12-slim
WORKDIR /klar
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY config.toml manage.py ./
COPY server/ server/
COPY --from=content /klar/content content/
COPY --from=web /web/dist web/dist
RUN useradd --uid 1000 klar && mkdir data && chown klar data
USER klar
CMD ["uvicorn", "server.app:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips", "*"]
