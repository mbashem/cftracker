import { useCallback, useEffect, useRef, type Key } from "react";
import { faGrip } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { isDefined } from "../../../util/util";
import Button from "../buttons/Button";
import ConfirmCancelButtons from "../buttons/ConfirmCancelButtons";
import type { ReorderConfirmation } from "./useTable";

interface Props {
    rowKey: Key;
    registerHandle: (element: HTMLButtonElement | null) => void;
    disabledReason?: string;
    confirmation?: ReorderConfirmation;
}

/** Switches between a row's drag grip and confirmation buttons, moving focus with them. */
export default function TableReorderHandle({ rowKey, registerHandle, disabledReason, confirmation }: Props) {
    const confirming = isDefined(confirmation);
    const grip = useRef<HTMLButtonElement>(null);
    const attachGrip = useCallback((element: HTMLButtonElement | null) => {
        grip.current = element;
        registerHandle(element);
    }, [registerHandle]);
    const confirmButton = useRef<HTMLButtonElement>(null);
    const wasConfirming = useRef(false);

    useEffect(() => {
        if (confirming) confirmButton.current?.focus();
        else if (wasConfirming.current) grip.current?.focus();
        wasConfirming.current = confirming;
    }, [confirming]);

    if (confirming) {
        return (
            <ConfirmCancelButtons
                label="Save or cancel reorder"
                buttonClassName="px-1"
                confirm={{
                    label: "Confirm reorder", ref: confirmButton, "aria-disabled": confirmation.confirmationDisabled,
                    onClick: confirmation.confirmationDisabled ? undefined : confirmation.confirm,
                }}
                cancel={{
                    label: "Cancel reorder", "aria-disabled": confirmation.cancelDisabled,
                    onClick: confirmation.cancelDisabled ? undefined : confirmation.cancel,
                }}
            />
        );
    }
    const instructions = disabledReason ?? "Drag to reorder. With the keyboard, press Space, use the arrow keys, then press Space again.";
    return (
        <Button ref={attachGrip} compact variant="ghost" className="table-reorder-handle px-1"
            aria-label={`Reorder ${String(rowKey)}`} aria-description={instructions} title={instructions} aria-disabled={isDefined(disabledReason)}>
            <FontAwesomeIcon icon={faGrip} />
        </Button>
    );
}
