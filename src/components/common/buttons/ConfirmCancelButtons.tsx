import type { ComponentProps } from "react";
import { faCheck, faXmark } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import Button from "./Button";

interface Action extends Pick<ComponentProps<typeof Button>, "ref" | "type" | "disabled" | "aria-disabled" | "onClick"> {
    label: string;
}

interface Props {
    label: string;
    confirm: Action;
    cancel: Omit<Action, "type">;
    buttonClassName?: string;
}

/** Renders accessible check and cross buttons for click or form actions. */
export default function ConfirmCancelButtons({ label, confirm, cancel, buttonClassName }: Props) {
    const { label: confirmLabel, ...confirmProps } = confirm;
    const { label: cancelLabel, ...cancelProps } = cancel;

    return (
        <div className="d-inline-flex justify-content-center" role="group" aria-label={label}>
            <Button {...confirmProps} compact variant="ghost" className={buttonClassName} aria-label={confirmLabel} title={confirmLabel}>
                <FontAwesomeIcon icon={faCheck} />
            </Button>
            <Button {...cancelProps} compact variant="ghost" className={buttonClassName} aria-label={cancelLabel} title={cancelLabel}>
                <FontAwesomeIcon icon={faXmark} />
            </Button>
        </div>
    );
}
