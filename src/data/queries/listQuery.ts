import { createApi } from '@reduxjs/toolkit/query/react';
import { createBaseQuery, hasAuthenticatedAccount } from './baseQuery';
import {
	jsonToList, jsonToListItem, practiceToJson,
	type List, type ListItem, type ListWithItem, type ListItemInput,
	type ListAddResult, type ListMoveResult, type ListRemoveResult, type PracticeFields,
} from '../../types/list';

export enum ListApiTags {
	Lists = "Lists",
	ProblemRating = "ProblemRating",
}
/** Identifies the cache entry for one list. */
function IndividualPostTag(listId: number) {
	return [{ "type": ListApiTags.Lists, "id": listId }];
}

/** Identifies cached lists that carry a given problem's personal rating. */
export function problemRatingTag(problemId: string) {
	return { type: ListApiTags.ProblemRating, id: problemId };
}

const baseQuery = createBaseQuery();

interface OrderResponse {
	order: { problem_id: string; position: number }[];
	rebalanced: boolean;
}

/** Converts server position entries to the client order shape. */
function readOrder({ order, rebalanced }: OrderResponse) {
	return {
		order: order.map(({ problem_id, position }) => ({ problemId: problem_id, position })),
		rebalanced,
	};
}

/** Sorts by saved position with deterministic timestamp and ID tie-breakers. */
function compareListItems(first: ListItem, second: ListItem) {
	return first.position - second.position
		|| first.createdAt.localeCompare(second.createdAt)
		|| first.problemId.localeCompare(second.problemId);
}

export const listApi = createApi({
	reducerPath: 'listApi',
	baseQuery: (args, api, extraOptions) => {
		if (!hasAuthenticatedAccount(api.getState())) {
			return { error: { status: 401, data: { error: "Sign in to manage lists." } } };
		}
		return baseQuery(args, api, extraOptions);
	},
	tagTypes: [ListApiTags.Lists, ListApiTags.ProblemRating],
	endpoints: (builder) => ({
		getAllLists: builder.query<List[], void>({
			query: () => ({
				url: `/lists`,
				method: 'GET',
			}),
			providesTags: [ListApiTags.Lists],
			transformResponse: (response: any) => {
				return response.lists.map((list: any) => jsonToList(list));
			}
		}),
		createList: builder.mutation<List, Partial<List> & Pick<List, 'name'>>({
			query: (body) => ({
				url: `/lists`,
				method: 'POST',
				body,
			}),
			transformResponse: (response: any) => {
				return jsonToList(response.list);
			},
			invalidatesTags: [ListApiTags.Lists]
		}),
		getList: builder.query<ListWithItem, number>({
			query: (listID) => ({
				url: `/lists/${listID}`,
				method: 'GET',
			}),
			transformResponse: (response: any) => {
				const items = response.items.map((item: any) => jsonToListItem(item));
				items.sort(compareListItems);
				return {
					...jsonToList(response.list),
					items,
				};
			},
			providesTags: (result, _error, arg) => [
				...IndividualPostTag(arg),
				...(result?.items.map(item => problemRatingTag(item.problemId)) ?? []),
			],
		}),
		updateListName: builder.mutation<void, { listId: number; name: string; }>({
			query: ({ listId, name }) => ({
				url: `/lists/${listId}`,
				method: 'PUT',
				body: { name },
			}),
			invalidatesTags: [ListApiTags.Lists]
		}),
		deleteList: builder.mutation<void, number>({
			query: (listID) => ({
				url: `/lists/${listID}`,
				method: 'DELETE',
			}),
			invalidatesTags: [ListApiTags.Lists]
		}),
		addToList: builder.mutation<ListAddResult, { listId: number; items: ListItemInput[]; beforeProblemId?: string }>({
			query: ({ listId, items, beforeProblemId }) => ({
				url: `/lists/${listId}/items`,
				method: 'POST',
				body: {
					items: items.map(item => ({ problem_id: item.problemId, ...practiceToJson(item) })),
					before_problem_id: beforeProblemId,
				},
			}),
			transformResponse: (response: OrderResponse & { added?: unknown[]; duplicate_problem_ids?: string[] }) => ({
				...readOrder(response),
				added: (response.added ?? []).map(jsonToListItem),
				duplicateProblemIds: response.duplicate_problem_ids ?? [],
			}),
			invalidatesTags: (_result, _error, arg) => IndividualPostTag(arg.listId),
		}),
		updateListItem: builder.mutation<ListItem, { listId: number; problemId: string; patch: PracticeFields }>({
			query: ({ listId, problemId, patch }) => ({
				url: `/lists/${listId}/item/${encodeURIComponent(problemId)}`,
				method: 'PATCH',
				body: practiceToJson(patch),
			}),
			transformResponse: (response: { item: unknown }) => jsonToListItem(response.item),
			/** Applies a confirmed practice edit to the cached row. */
			async onQueryStarted({ listId, problemId }, { dispatch, queryFulfilled }) {
				try {
					const { data: { status, helpUsed, solvedOn, timeSpent, notes, difficulty, updatedAt } } = await queryFulfilled;
					dispatch(updateCachedListItem(listId, problemId, { status, helpUsed, solvedOn, timeSpent, notes, difficulty, updatedAt }));
				} catch {
					// Failed writes leave the cached row unchanged.
				}
			},
			invalidatesTags: (_result, _error, arg) => IndividualPostTag(arg.listId),
		}),
		/** Moves a group before the supplied anchor or to the list end. */
		moveListItems: builder.mutation<ListMoveResult, { listId: number; problemIds: string[]; beforeProblemId?: string }>({
			query: ({ listId, problemIds, beforeProblemId }) => ({
				url: `/lists/${listId}/items/move`,
				method: 'POST',
				body: { problem_ids: problemIds, before_problem_id: beforeProblemId },
			}),
			transformResponse: (response: OrderResponse & { absent_problem_ids?: string[] }) => ({
				...readOrder(response),
				absentProblemIds: response.absent_problem_ids ?? [],
			}),
			/** Merges confirmed positions and removes absent rows while the list refetches. */
			async onQueryStarted({ listId }, { dispatch, queryFulfilled }) {
				try {
					const { data: { order, absentProblemIds } } = await queryFulfilled;
					const positions = new Map(order.map(item => [item.problemId, item.position]));
					const missingProblemIds = new Set(absentProblemIds);
					dispatch(listApi.util.updateQueryData("getList", listId, list => {
						// Only the selected IDs the server reports absent are removed from the cache.
						list.items = list.items.filter(item => !missingProblemIds.has(item.problemId));
						// An ordinary move returns positions for the moved rows. Other positions stay as cached.
						for (const item of list.items) {
							const position = positions.get(item.problemId);
							if (position !== undefined) item.position = position;
						}
						list.items.sort(compareListItems);
					}, false));
				} catch {
					// Failed moves leave the order unchanged until the list is refetched.
				}
			},
			invalidatesTags: (_result, _error, arg) => IndividualPostTag(arg.listId),
		}),
		deleteFromList: builder.mutation<ListRemoveResult, { listId: number; problemIds: string[] }>({
			query: ({ listId, problemIds }) => ({
				url: `/lists/${listId}/items/remove`,
				method: 'POST',
				body: { problem_ids: problemIds },
			}),
			transformResponse: (response: OrderResponse & { removed_problem_ids?: string[]; absent_problem_ids?: string[] }) => ({
				...readOrder(response),
				removedProblemIds: response.removed_problem_ids ?? [],
				absentProblemIds: response.absent_problem_ids ?? [],
			}),
			invalidatesTags: (_result, _error, arg) => IndividualPostTag(arg.listId),
		}),
	}),
});

/** Builds a cache patch for the supplied fields on one saved row. */
export function updateCachedListItem(
	listId: number,
	problemId: string,
	changes: PracticeFields & Pick<ListItem, "updatedAt" | "myRating">,
) {
	return listApi.util.updateQueryData("getList", listId, list => {
		const item = list.items.find(item => item.problemId === problemId);
		if (item) Object.assign(item, changes);
	}, false);
}

export const { useCreateListMutation, useGetListQuery } = listApi;
