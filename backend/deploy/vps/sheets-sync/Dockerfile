FROM alpine:3.23
RUN apk add --no-cache ca-certificates openssl postgresql-client python3
COPY *.py /app/
ENTRYPOINT ["python3", "-B", "/app/sheets_sync.py"]
