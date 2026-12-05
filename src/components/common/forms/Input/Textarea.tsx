import type { ComponentPropsWithRef } from "react";
import "./Textarea.css";

interface TextareaProps extends Omit<ComponentPropsWithRef<"textarea">, "onChange"> {
    compact?: boolean;
    onValueChange: (value: string) => void;
}

type Props = TextareaProps & ({ autoGrow?: false } | { autoGrow: true; value: string });

export default function Textarea({ compact, autoGrow, className = "", onValueChange, ...props }: Props) {
    const appearance = `form-control${compact ? " form-control-sm" : ""} ${className}`.trim();
    const input = <textarea {...props} className={appearance}
        onChange={event => onValueChange(event.currentTarget.value)} />;
    if (!autoGrow) return input;

    // The mirror sizes the grid to the wrapped text. The trailing character preserves a final blank line.
    return (
        <div className="textarea-auto-grow">
            {input}
            <div className={appearance} aria-hidden="true">{props.value}{"\u200b"}</div>
        </div>
    );
}
