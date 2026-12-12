import { skipToken } from "@reduxjs/toolkit/query";
import { useCallback } from "react";
import { listApi } from "../queries/listQuery";
import { backendErrorMessage } from "../queries/baseQuery";
import useUser from "../../hooks/useUser";
import type { ListItemInput, PracticeFields } from "../../types/list";

function useListApi() {
	const { user } = useUser();
	const [createListMutation] = listApi.useCreateListMutation();
	const [addProblemToListMutation] = listApi.useAddToListMutation();
	const [deleteListMutation] = listApi.useDeleteListMutation();
	const [updateListMutation] = listApi.useUpdateListNameMutation();
	const [fetchIndividualListQuery] = listApi.useLazyGetListQuery();
	const [deleteProblemFromListMutation] = listApi.useDeleteFromListMutation();
	const [updateListItemMutation] = listApi.useUpdateListItemMutation();
	const [moveListItemsMutation] = listApi.useMoveListItemsMutation();

	async function getListWithItems(listId: number) {
		try {
			const list = await fetchIndividualListQuery(listId).unwrap();
			return list;
		} catch (err: any) {
			console.log(err);
			let errorMessage = err?.data?.error ?? "Couldn't find the list";
			throw new Error(errorMessage);
		}
	}

	async function createList(listName: string) {
		try {
			const list: any = await createListMutation({ name: listName }).unwrap();
			return list;
		} catch (err: any) {
			console.log(err);
			let errorMessage = err?.data?.error ?? "Failed to create a list!";
			throw new Error(errorMessage);
		}
	}

	/** Append a batch or insert it before one existing problem. */
	function addProblemsToList(listId: number, problemIds: string[], beforeProblemId?: string) {
		return addListItems(listId, problemIds.map(problemId => ({ problemId })), beforeProblemId);
	}

	async function addListItems(listId: number, items: ListItemInput[], beforeProblemId?: string) {
		try {
			return await addProblemToListMutation({ listId, items, beforeProblemId }).unwrap();
		} catch (error) {
			throw Object.assign(new Error(backendErrorMessage(error, "Failed to add to list!")), { cause: error });
		}
	}

	const updateListItem = useCallback(async (listId: number, problemId: string, patch: PracticeFields) => {
		try {
			return await updateListItemMutation({ listId, problemId, patch }).unwrap();
		} catch (error) {
			throw new Error(backendErrorMessage(error, "Failed to save practice details."));
		}
	}, [updateListItemMutation]);

	/** Saves the selected problems before the anchor or at the end of the list. */
	const moveListItems = useCallback(async (listId: number, problemIds: string[], beforeProblemId?: string) => {
		try {
			return await moveListItemsMutation({ listId, problemIds, beforeProblemId }).unwrap();
		} catch (error) {
			throw new Error(backendErrorMessage(error, "Failed to move list items."));
		}
	}, [moveListItemsMutation]);

	/** Remove one or more problems through the sole bulk-remove contract. */
 async function removeProblemsFromList(listId: number, problemIds: string[]) {
		try {
			return await deleteProblemFromListMutation({ listId, problemIds }).unwrap();
		} catch (err: any) {
			console.log(err);
			let errorMessage = err?.data?.error ?? "Failed to delete from list!";
			throw new Error(errorMessage);
		}
	}

	async function deleteList(listId: number) {
		try {
			const list: any = await deleteListMutation(listId).unwrap();
			return list;
		} catch (err: any) {
			console.log(err);
			let errorMessage = err?.data?.error ?? "Failed to delete the list!";
			throw new Error(errorMessage);
		}
	}

	async function updateListName(listId: number, newName: string) {
		try {
			const list: any = await updateListMutation({ listId, name: newName }).unwrap();
			return list;
		} catch (err: any) {
			console.log(err);
			let errorMessage = err?.data?.error ?? "Failed to update the list!";
			throw new Error(errorMessage);
		}
	}

	function useGetAllListsQuery(options: { skip?: boolean } = {}) {
		const query = listApi.useGetAllListsQuery(undefined, { skip: user === undefined || options.skip });
		return { ...query, data: user === undefined ? undefined : query.currentData };
	}

	function useGetListQuery(listId: number | undefined) {
		const query = listApi.useGetListQuery(user === undefined ? skipToken : listId ?? skipToken);
		return { ...query, data: listId === undefined || user === undefined ? undefined : query.currentData };
	}

	return {
		getListWithItems, createList, addProblemsToList, addListItems, removeProblemsFromList,
		updateListItem, moveListItems, deleteList, updateListName, useGetAllListsQuery, useGetListQuery,
	};
}

export default useListApi;
