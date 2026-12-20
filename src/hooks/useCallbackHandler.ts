import { useEffect } from "react";
import { matchPath } from "react-router";
import { useLocation } from "react-router";
import useToast from "./useToast";
import { Path } from "../util/route/path";
import useUser from "./useUser";
import useAppNavigation from "./useAppNavigation";
import { BACKEND_API_URL } from "../util/env";

function useCallbackHandler() {
	const { handleGithubCallback } = useUser();
	const location = useLocation();
	const { showErrorToast, showGeneralToast } = useToast();
	const { navigateTo } = useAppNavigation();

	useEffect(() => {
		const query = new URLSearchParams(location.search);
		const code = query.get('code');
		const state = query.get('state');

		if (matchPath(location.pathname, "/callback/auth-gh") && code !== null) {
			if (!BACKEND_API_URL) {
				navigateTo(Path.CONTESTS);
				return;
			}
			if (state === null) {
				showErrorToast("Authentication failed!");
				navigateTo(Path.CONTESTS);
				return;
			}
			showGeneralToast("Authenticating...");
			handleGithubCallback(code, state)
				.catch(err => showErrorToast(err?.message ?? "Authentication failed!"));
			navigateTo(Path.CONTESTS);
		}

	}, [location.pathname, location.search]);
}

export default useCallbackHandler;
