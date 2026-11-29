package middlewares

import (
    "encoding/json"
    "errors"
    "io"
)

// DecodeJSON accepts one JSON value and rejects unknown fields.
func DecodeJSON(body io.Reader, value any) error {
    decoder := json.NewDecoder(body)
    decoder.DisallowUnknownFields()
    if err := decoder.Decode(value); err != nil {
        return err
    }
    // Read just one token to detect trailing content without allocating a second value.
    if _, err := decoder.Token(); err != io.EOF {
        return errors.New("unexpected content after JSON value")
    }
    return nil
}
