import type { AriaAttributes } from "react";
import "./Textarea.css";

interface TextareaProps extends Pick<AriaAttributes, "aria-label" | "aria-invalid" | "aria-describedby"> {
    value: string;
    rows?: number;
    placeholder?: string;
    readOnly?: boolean;
    compact?: boolean;
    autoGrow?: boolean;
    onValueChange: (value: string) => void;
}

/** Renders a controlled textarea that can grow to fit wrapped text. */
export default function Textarea({ value, compact, autoGrow, onValueChange, ...props }: TextareaProps) {
    const appearance = compact ? "form-control form-control-sm" : "form-control";
    const input = <textarea {...props} className={appearance} value={value}
        onChange={event => onValueChange(event.currentTarget.value)} />;
    if (!autoGrow) return input;

    // The mirror sizes the grid to the wrapped text. The trailing character preserves a final blank line.
    return (
        <div className="textarea-auto-grow">
            {input}
            <div className={appearance} aria-hidden="true">{value}{"\u200b"}</div>
        </div>
    );
}
