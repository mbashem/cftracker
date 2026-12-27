package middlewares

import (
	"bytes"
	"io"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/mbashem/cftracker/backend/internal/utils"
)

// LimitRequestBody reads at most the cap plus one byte before handlers decode JSON.
// Reading the complete bounded body also catches oversized trailing JSON/whitespace
// and chunked requests, regardless of Content-Length or decoder read-ahead.
func LimitRequestBody(capBytes int) gin.HandlerFunc {
	return func(context *gin.Context) {
		bufferRequestBody(context, capBytes)
	}
}

func bufferRequestBody(context *gin.Context, capBytes int) {
	if context.Request.Body == nil {
		return
	}
	defer context.Request.Body.Close()
	body, err := io.ReadAll(http.MaxBytesReader(context.Writer, context.Request.Body, int64(capBytes)))
	if err != nil {
		utils.AbortRequestForBodyReadError(context, capBytes, err)
		return
	}
	context.Request.Body = io.NopCloser(bytes.NewReader(body))
}
