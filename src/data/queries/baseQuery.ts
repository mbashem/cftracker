import { fetchBaseQuery } from "@reduxjs/toolkit/query";
import { BACKEND_API_URL } from "../../util/env";
import { StorageService } from "../../util/StorageService";
import type { UserState } from "../reducers/userSlice";

export function hasAuthenticatedAccount(state: unknown) {
	const { userList } = state as { userList: UserState };
	return userList.authenticationStatus === "authenticated" && Boolean(userList.user);
}

export function backendErrorMessage(error: unknown, fallback: string) {
	const message = (error as { data?: { error?: unknown } } | undefined)?.data?.error;
	return typeof message === "string" ? message : fallback;
}

export function createBaseQuery(append: string = ""): ReturnType<typeof fetchBaseQuery> {
	const baseQuery = fetchBaseQuery({
		baseUrl: BACKEND_API_URL + append,
		credentials: "include",
		prepareHeaders: (headers) => {
			const token = StorageService.getJWTToken();
			if (token) {
				headers.set('Authorization', `Bearer ${token}`);
			}
			return headers;
		}
	});
	return (args, api, extraOptions) => {
		if (!BACKEND_API_URL) {
			return { error: { status: "CUSTOM_ERROR", error: "Backend API URL is not configured." } };
		}
		return baseQuery(args, api, extraOptions);
	};
}
