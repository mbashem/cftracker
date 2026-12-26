package lists

import (
	"github.com/gin-gonic/gin"
	"github.com/mbashem/cftracker/backend/internal/limits"
	"github.com/mbashem/cftracker/backend/internal/middlewares"
)

// RegisterRoutes receives the authenticated API group from the central registrar.
func RegisterRoutes(server gin.IRouter, api *API) {
	listServer := server.Group("/lists")
	standard := listServer.Group("", middlewares.LimitRequestBody(limits.RequestBodyBytes))
	standard.GET("", api.GetAllLists)
	standard.POST("", api.CreateListHandler)
	standard.GET("/:listId", api.GetListHandler)
	standard.PUT("/:listId", api.UpdateListNameHandler)
	standard.DELETE("/:listId", api.DeleteListHandler)
	standard.PATCH("/:listId/item/:itemId", api.UpdateItemHandler)

	collection := listServer.Group("/:listId/items")
	collection.POST("", api.BulkAddHandler)
	collection.POST("/move", api.MoveItemsHandler)
	collection.POST("/remove", api.BulkRemoveHandler)
}
