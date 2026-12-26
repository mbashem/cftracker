import { createListenerMiddleware } from "@reduxjs/toolkit";
import { listApi } from "../queries/listQuery";
import { userApi } from "../queries/userQuery";
import type { UserState } from "../reducers/userSlice";
import { StorageService } from "../../util/StorageService";

export const authenticationListener = createListenerMiddleware<{ userList: UserState }>();

authenticationListener.startListening({
  predicate: (_action, current, previous) => (
    current.userList.sessionToken !== previous.userList.sessionToken
    || (previous.userList.authenticationStatus === 'authenticated'
      && current.userList.authenticationStatus !== 'authenticated')
    || (!current.userList.sessionToken
      && current.userList.authenticationVersion !== previous.userList.authenticationVersion)
  ),
  effect: (_action, api) => {
    const token = api.getState().userList.sessionToken;
    const storedToken = StorageService.getJWTToken();
    if (token && token !== storedToken) StorageService.setJWTToken(token);
    // A stale tab may clear its own state after another tab saved a new session.
    if (!token && storedToken && storedToken === api.getOriginalState().userList.sessionToken) {
      StorageService.removeJWTToken();
    }
    api.dispatch(listApi.util.resetApiState());
    api.dispatch(userApi.util.resetApiState());
  },
});
