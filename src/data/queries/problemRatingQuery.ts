import { hasAuthenticatedAccount } from "./baseQuery";
import { listApi, problemRatingTag, updateCachedListItem } from "./listQuery";
import { userApi } from "./userQuery";
import type { RootState } from "../store";

export const { useSetProblemRatingMutation } = userApi.injectEndpoints({
    endpoints: builder => ({
        setProblemRating: builder.mutation<void, { problemId: string; rating: number | null }>({
            async queryFn({ problemId, rating }, api, _options, baseQuery) {
                if (!hasAuthenticatedAccount(api.getState())) {
                    return { error: { status: 401, data: { error: "Sign in to save your rating." } } };
                }
                const { error } = await baseQuery({
                    url: `/problems/${encodeURIComponent(problemId)}/rating`,
                    method: "PUT",
                    body: { my_rating: rating },
                });
                return error ? { error } : { data: undefined };
            },
            async onQueryStarted({ problemId, rating }, { dispatch, getState, queryFulfilled }) {
                const { sessionToken, authenticationVersion } = (getState() as RootState).userList;
                try {
                    await queryFulfilled;
                } catch {
                    return;
                }
                const state = getState() as RootState;
                if (sessionToken !== state.userList.sessionToken || authenticationVersion !== state.userList.authenticationVersion) return;
                const tags = [problemRatingTag(problemId)];
                for (const query of listApi.util.selectInvalidatedBy(state, tags)) {
                    dispatch(updateCachedListItem(query.originalArgs, problemId, { myRating: rating }));
                }
                dispatch(listApi.util.invalidateTags(tags));
            },
        }),
    }),
});
