import type { ReactNode } from "react";
import ExperimentalIcon from "./ExperimentalIcon";

interface ExperimentalBadgeProps {
    experimental?: boolean;
    children: ReactNode;
    className?: string;
}

export default function ExperimentalBadge({ experimental, children, className }: ExperimentalBadgeProps) {
    if (!experimental) return children;

    return (
        <span className={`d-inline-block position-relative${className ? ` ${className}` : ""}`}>
            {children}
            <ExperimentalIcon />
        </span>
    );
}
