package utils

import (
    "encoding/json"
    "errors"
    "fmt"
    "io"
    "net/http"

    "github.com/gin-gonic/gin"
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

// DecodeBoundedJSON decodes directly from the size-limited body and aborts on body read errors.
// A JSON error is left to the caller so handlers can preserve their validation messages.
func DecodeBoundedJSON(context *gin.Context, capBytes int, value any) error {
    body := http.MaxBytesReader(context.Writer, context.Request.Body, int64(capBytes))
    defer body.Close()
    decodeErr := DecodeJSON(body, value)
    if decodeErr != nil {
        // Check for an oversized remainder even if decoding stopped at invalid JSON.
        if _, readErr := io.Copy(io.Discard, body); readErr != nil {
            AbortRequestForBodyReadError(context, capBytes, readErr)
        }
    }
    return decodeErr
}

// AbortRequestForBodyReadError sends 413 when the body exceeds the cap and 400 for other read failures.
func AbortRequestForBodyReadError(context *gin.Context, capBytes int, err error) {
    var oversized *http.MaxBytesError
    if !errors.As(err, &oversized) {
        context.AbortWithStatusJSON(http.StatusBadRequest, gin.H{"error": "Failed to read request body"})
        return
    }
    size, unit := capBytes/1024, "KiB"
    if capBytes%(1024*1024) == 0 {
        size, unit = capBytes/(1024*1024), "MiB"
    }
    message := fmt.Sprintf("Request body exceeds %d %s", size, unit)
    context.AbortWithStatusJSON(http.StatusRequestEntityTooLarge, gin.H{"error": message})
}
