import base64
import json
from pathlib import Path
import subprocess
import tempfile
import time
from typing import Any, TypeAlias, TypedDict
from urllib.error import HTTPError
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen

from row_data import EncodedRow, packed

SCOPE = "https://www.googleapis.com/auth/spreadsheets"
TOKEN_URL = "https://oauth2.googleapis.com/token"

SheetRequest: TypeAlias = dict[str, Any]
SheetTabTitle: TypeAlias = str

class GridProperties(TypedDict):
    rowCount: int
    columnCount: int

class TabProperties(TypedDict):
    sheetId: int
    title: SheetTabTitle
    gridProperties: GridProperties

class SheetsBatchRejected(RuntimeError):
    def __init__(self, status: int, *, first_attempt: bool) -> None:
        self.status = status
        self.first_attempt = first_attempt
        super().__init__(f"Google Sheets rejected the batch (HTTP {status})")

class GoogleSheets:
    def __init__(self, spreadsheet_id: str, service_account_key_path: Path) -> None:
        self.base = f"https://sheets.googleapis.com/v4/spreadsheets/{quote(spreadsheet_id, safe='')}"
        self.service_account_key_path = service_account_key_path
        self.token: str | None = None
        self.token_expires_at = 0

    def access_token(self) -> str:
        if self.token is not None and time.monotonic() < self.token_expires_at:
            return self.token

        account = json.loads(self.service_account_key_path.read_text())
        now = int(time.time())
        claims = {"iss": account["client_email"], "scope": SCOPE, "aud": TOKEN_URL,
                  "iat": now, "exp": now + 3600}

        def segment(value: bytes) -> bytes:
            return base64.urlsafe_b64encode(value).rstrip(b"=")

        message = segment(b'{"alg":"RS256","typ":"JWT"}') + b"." + segment(packed(claims).encode())
        # Sign without leaving a named copy of the private key on disk.
        with tempfile.TemporaryFile() as key:
            key.write(account["private_key"].encode())
            key.seek(0)
            fd = key.fileno()
            signature = subprocess.run(
                ["openssl", "dgst", "-sha256", "-sign", f"/dev/fd/{fd}"],
                input=message, capture_output=True, pass_fds=(fd,), timeout=10,
            )
            if signature.returncode:
                raise RuntimeError("Google service account signing failed")

        assertion = message + b"." + segment(signature.stdout)
        form = urlencode({"grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer",
                          "assertion": assertion}).encode()
        token = self.request(TOKEN_URL, form, {"Content-Type": "application/x-www-form-urlencoded"})
        access_token: str = token["access_token"]
        self.token = access_token
        self.token_expires_at = time.monotonic() + int(token["expires_in"]) - 60
        return access_token

    @staticmethod
    def request(
        url: str, data: bytes | None = None, headers: dict[str, str] | None = None, retry: bool = False,
    ) -> dict[str, Any]:
        attempt = 0
        while True:
            try:
                with urlopen(Request(url, data=data, headers=headers or {}), timeout=200) as response:
                    return json.load(response)
            except HTTPError as error:
                status = error.code
                error.close()
                # A rejection after an HTTP retry cannot rule out a write on an earlier attempt.
                if url.endswith(":batchUpdate") and status in (400, 413, 422):
                    raise SheetsBatchRejected(status, first_attempt=attempt == 0) from None
                if not retry or status not in (429, 500, 502, 503, 504) or attempt == 4:
                    raise RuntimeError(f"Google API returned HTTP {status}") from None
                time.sleep(2 ** attempt)
                attempt += 1

    def api(self, suffix: str, payload: object = None, retry: bool = True) -> dict[str, Any]:
        headers = {"Authorization": f"Bearer {self.access_token()}"}
        data = None
        if payload is not None:
            headers["Content-Type"] = "application/json"
            data = packed(payload).encode()
        return self.request(self.base + suffix, data, headers, retry)

    def tabs(self) -> dict[SheetTabTitle, TabProperties]:
        fields = urlencode({"fields": "sheets.properties(sheetId,title,gridProperties(rowCount,columnCount))"})
        return {tab["properties"]["title"]: tab["properties"]
                for tab in self.api("?" + fields).get("sheets", [])}

    def values(self, table: str) -> list[EncodedRow]:
        return self.api(f"/values/{table}?valueRenderOption=UNFORMATTED_VALUE").get("values", [])

    def write(self, requests: list[SheetRequest], retry: bool = True) -> None:
        self.api(":batchUpdate", {"requests": requests}, retry=retry)

def update_cells(tab_id: int, row_number: int, values: EncodedRow) -> SheetRequest:
    # Write literal strings and clear blank cells so reused rows keep no values from the old record.
    return {"updateCells": {
        "start": {"sheetId": tab_id, "rowIndex": row_number - 1, "columnIndex": 0},
        "rows": [{"values": [
            {"userEnteredValue": {"stringValue": value}} if value else {}
            for value in values
        ]}],
        "fields": "userEnteredValue",
    }}

def resize(tab_id: int, rows: int, columns: int | None = None) -> SheetRequest:
    grid = {"rowCount": rows}
    fields = "gridProperties.rowCount"
    if columns is not None:
        grid["columnCount"] = columns
        fields += ",gridProperties.columnCount"
    return {"updateSheetProperties": {
        "properties": {"sheetId": tab_id, "gridProperties": grid},
        "fields": fields,
    }}
