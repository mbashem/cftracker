import { useContext, useEffect, useRef, type Key } from "react";
import { faGrip } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { isDefined } from "../../../../util/util";
import Button from "../../buttons/Button";
import ConfirmCancelButtons from "../../buttons/ConfirmCancelButtons";
import { TableReorderContext } from "./useTableReorderGesture";

/** Switches between a row's drag grip and confirmation buttons, moving focus with them. */
export default function TableReorderHandle({ rowKey, label = `Reorder ${String(rowKey)}` }: { rowKey: Key; label?: string }) {
    const controls = useContext(TableReorderContext);
    const confirming = controls?.pendingKey === rowKey;
    const grip = useRef<HTMLButtonElement>(null);
    const confirmButton = useRef<HTMLButtonElement>(null);
    const wasConfirming = useRef(false);

    useEffect(() => {
        if (confirming) confirmButton.current?.focus();
        else if (wasConfirming.current) grip.current?.focus();
        wasConfirming.current = confirming;
    }, [confirming]);

    if (!controls) return null;
    if (confirming) {
        return (
            <ConfirmCancelButtons
                label="Save or cancel reorder"
                buttonClassName="px-1"
                confirm={{
                    label: "Confirm reorder", ref: confirmButton, "aria-disabled": controls.confirmationDisabled,
                    onClick: controls.confirmationDisabled ? undefined : controls.confirm,
                }}
                cancel={{
                    label: "Cancel reorder", "aria-disabled": controls.confirmationDisabled,
                    onClick: controls.confirmationDisabled ? undefined : controls.cancel,
                }}
            />
        );
    }
    const instructions = controls.disabledReason ?? "Drag to reorder. With the keyboard, press Space, use the arrow keys, then press Space again.";
    return (
        <Button ref={grip} compact variant="ghost" className="table-reorder-handle px-1"
            aria-label={label} aria-description={instructions} title={instructions} aria-disabled={isDefined(controls.disabledReason)}
            onPointerDown={event => controls.onPointerDown(event, rowKey)}
            onPointerMove={controls.onPointerMove} onPointerUp={controls.onPointerUp}
            onPointerCancel={controls.onPointerCancel} onLostPointerCapture={controls.onPointerCancel}
            onKeyDown={event => controls.onKeyDown(event, rowKey)} onBlur={() => controls.onBlur(rowKey)}>
            <FontAwesomeIcon icon={faGrip} />
        </Button>
    );
}
