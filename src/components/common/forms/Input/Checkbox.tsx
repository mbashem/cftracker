import { useCallback, type ComponentPropsWithRef } from "react";

interface Props extends Omit<ComponentPropsWithRef<"input">, "type" | "onChange"> {
    indeterminate?: boolean;
    onCheckedChange: (checked: boolean) => void;
}

export default function Checkbox({ className = "", indeterminate = false, onCheckedChange, ref, ...props }: Props) {
    const inputRef = useCallback((input: HTMLInputElement | null) => {
        if (input) input.indeterminate = indeterminate;
        if (typeof ref === "function") return ref(input);
        if (ref) ref.current = input;
    }, [indeterminate, ref]);
    return <input {...props} ref={inputRef} type="checkbox" className={`form-check-input ${className}`.trim()}
        onChange={event => onCheckedChange(event.currentTarget.checked)} />;
}
