import { fetchBaseQuery, type BaseQueryFn, type FetchArgs, type FetchBaseQueryError, type FetchBaseQueryMeta } from "@reduxjs/toolkit/query";
import { BACKEND_API_URL } from "../../util/env";
import { removeUser, type UserState } from "../reducers/userSlice";

export interface BackendRequestOptions {
	publicRequest?: boolean;
}

export function hasAuthenticatedAccount(state: unknown) {
	const { userList } = state as { userList: UserState };
	return userList.authenticationStatus === "authenticated" && Boolean(userList.user);
}

export function backendErrorMessage(error: unknown, fallback: string) {
	const message = (error as { data?: { error?: unknown } } | undefined)?.data?.error;
	return typeof message === "string" ? message : fallback;
}

export function createBaseQuery(append: string = ""): BaseQueryFn<string | FetchArgs, unknown, FetchBaseQueryError, BackendRequestOptions, FetchBaseQueryMeta> {
	const baseQuery = fetchBaseQuery({
		baseUrl: BACKEND_API_URL + append,
		credentials: "include",
		prepareHeaders: (headers, { getState, extraOptions }) => {
			const { sessionToken: token } = (getState() as { userList: UserState }).userList;
			if (token && !(extraOptions as BackendRequestOptions | undefined)?.publicRequest) {
				headers.set('Authorization', `Bearer ${token}`);
			}
			return headers;
		}
	});
	return async (args, api, extraOptions) => {
		if (!BACKEND_API_URL) {
			return { error: { status: "CUSTOM_ERROR", error: "Backend API URL is not configured." } };
		}
		const session = (api.getState() as { userList: UserState }).userList;
		const result = await baseQuery(args, api, extraOptions);
		if (extraOptions?.publicRequest || result.meta?.response?.status !== 401 ||
			session.authenticationStatus !== "authenticated" || !session.sessionToken) {
			return result;
		}
		// A response from a superseded session must not sign out the current account.
		const current = (api.getState() as { userList: UserState }).userList;
		if (current.authenticationVersion === session.authenticationVersion &&
			current.sessionToken === session.sessionToken && current.authenticationStatus === "authenticated") {
			api.dispatch(removeUser());
		}
		return result;
	};
}
