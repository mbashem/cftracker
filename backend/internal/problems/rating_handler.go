package problems

import (
    "context"
    "encoding/json"
    "log"
    "net/http"
    "strings"

    "github.com/gin-gonic/gin"
    "github.com/mbashem/cftracker/backend/internal/limits"
    "github.com/mbashem/cftracker/backend/internal/middlewares"
)

const (
    minRating  = 800
    maxRating  = 3500
    ratingStep = 100
)

type MyRatingRepository interface {
    SetProblemRating(ctx context.Context, userID int64, problemID string, rating *int64) error
}

type API struct {
    myRatings MyRatingRepository
}

func NewAPI(myRatings MyRatingRepository) *API {
    return &API{myRatings: myRatings}
}

func RegisterRoutes(server gin.IRouter, api *API) {
    server.PUT("/problems/:problemId/rating", api.setRating)
}

func (api *API) setRating(c *gin.Context) {
    problemID := strings.TrimSpace(c.Param("problemId"))
    var request struct {
        MyRating json.RawMessage `json:"my_rating"`
    }
    var rating *int64
    if !limits.ValidProblemID(problemID) ||
        middlewares.DecodeJSON(c.Request.Body, &request) != nil ||
        json.Unmarshal(request.MyRating, &rating) != nil {
        c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid format"})
        return
    }
    if rating != nil && (*rating < minRating || *rating > maxRating || *rating%ratingStep != 0) {
        c.JSON(http.StatusBadRequest, gin.H{"error": "My rating must be between 800 and 3500 in steps of 100."})
        return
    }
    userID := c.GetInt64(middlewares.UserIdKey)
    if err := api.myRatings.SetProblemRating(c.Request.Context(), userID, problemID, rating); err != nil {
        log.Printf("problem rating repository failed: user_id=%d error=%v", userID, err)
        c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to save personal rating"})
        return
    }
    c.Status(http.StatusNoContent)
}
