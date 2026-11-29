import { toast } from "react-toastify";
import { useCallback } from "react";

const toastOptions = {
	hideProgressBar: false,
	closeOnClick: true,
	pauseOnHover: true,
	draggable: true,
	theme: "dark",
} as const;

function useToast() {
	const showGeneralToast = useCallback((message: string, autoClose: number = 500) => {
		toast(message, {
			...toastOptions,
			position: "bottom-right",
			autoClose: autoClose,
		});
	}, []);

	const showSuccessToast = useCallback((message: string, autoClose: number = 3000) => {
		toast.success(message, {
			...toastOptions,
			position: "bottom-right",
			autoClose: autoClose,
			role: "status",
			toastId: message,
		});
	}, []);

	const showErrorToast = useCallback((message: string, autoClose: number = 1000) => {
		toast.error(message, {
			...toastOptions,
			position: "top-right",
			autoClose: autoClose,
		});
	}, []);

	return {
		showGeneralToast,
		showSuccessToast,
		showErrorToast
	};
}

export default useToast;
