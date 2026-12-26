import type { ReactNode } from "react";
import ExperimentalIcon from "./ExperimentalIcon";

interface ExperimentalBadgeProps {
    experimental?: boolean;
    children: ReactNode;
    className?: string;
    descriptionId?: string;
}

export default function ExperimentalBadge({ experimental, children, className, descriptionId }: ExperimentalBadgeProps) {
    if (!experimental) return children;

    return (
        <span className={`d-inline-block position-relative${className ? ` ${className}` : ""}`}>
            {children}
            <ExperimentalIcon />
            <span id={descriptionId} hidden={descriptionId !== undefined} className="visually-hidden">Experimental</span>
        </span>
    );
}
