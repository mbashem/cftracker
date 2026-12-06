import { useCallback, type ComponentPropsWithRef } from "react";

interface Props extends Omit<ComponentPropsWithRef<"input">, "type" | "onChange"> {
    indeterminate?: boolean;
    onCheckedChange: (checked: boolean) => void;
}

/** Renders a native checkbox with optional mixed-state support. */
export default function Checkbox({ className = "", indeterminate = false, onCheckedChange, ref, ...props }: Props) {
    /** Sets the mixed state and forwards the native input ref. */
    const inputRef = useCallback((input: HTMLInputElement | null) => {
        if (input) input.indeterminate = indeterminate;
        if (typeof ref === "function") return ref(input);
        if (ref) ref.current = input;
    }, [indeterminate, ref]);
    return <input {...props} ref={inputRef} type="checkbox" className={`form-check-input ${className}`.trim()}
        onChange={event => onCheckedChange(event.currentTarget.checked)} />;
}
