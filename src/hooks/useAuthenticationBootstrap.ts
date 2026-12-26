import { useEffect } from "react";
import { useAppDispatch } from "../data/store";
import { validateSession } from "../data/actions/authentication";
import { isBackendAccessEnabled } from "../util/backendAccess";
import { StorageService } from "../util/StorageService";

export default function useAuthenticationBootstrap() {
  const dispatch = useAppDispatch();
  useEffect(() => {
    dispatch((dispatch, getState) => {
      if (getState().userList.authenticationInitialized) return;
      const token = isBackendAccessEnabled() ? StorageService.getJWTToken() ?? undefined : undefined;
      void dispatch(validateSession(token));
    });
    function syncSession(event: StorageEvent) {
      if (event.storageArea !== localStorage ||
        (event.key !== null && event.key !== StorageService.Keys.JwtToken && event.key !== StorageService.Keys.BackendEnabled)) return;
      dispatch((dispatch, getState) => {
        // Use the current token since another tab may have already changed it again.
        const token = isBackendAccessEnabled() ? StorageService.getJWTToken() ?? undefined : undefined;
        if (token !== getState().userList.sessionToken) void dispatch(validateSession(token));
      });
    }
    window.addEventListener("storage", syncSession);
    return () => window.removeEventListener("storage", syncSession);
  }, [dispatch]);
}
