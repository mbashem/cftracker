FROM alpine:3.23
RUN apk add --no-cache ca-certificates openssl postgresql-client python3
COPY sheets_sync.py /app/sheets_sync.py
ENTRYPOINT ["python3", "-B", "/app/sheets_sync.py"]
