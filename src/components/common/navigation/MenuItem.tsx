import type { IconDefinition } from "@fortawesome/fontawesome-svg-core";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import type { ReactNode } from "react";
import { Link } from "react-router";
import ExperimentalBadge from "../display/ExperimentalBadge";

interface MenuItemBase {
  id: string;
  visible?: boolean;
  active?: boolean;
  experimental?: boolean;
}

export type MenuItemDefinition = MenuItemBase & (
  | { kind: "route"; label: string; to: string }
  | { kind: "action"; label: string; icon: IconDefinition; onSelect: () => void }
  | { kind: "link"; label: string; icon: IconDefinition; href: string }
  | { kind: "custom"; content: ReactNode }
);

export default function MenuItem({ item }: { item: MenuItemDefinition }) {
  let content: ReactNode;
  switch (item.kind) {
    case "route":
      content = (
        <Link to={item.to} className="nav-link">
          <ExperimentalBadge experimental={item.experimental} className="me-2">
            <span>{item.label}</span>
          </ExperimentalBadge>
        </Link>
      );
      break;
    case "custom":
      content = item.content;
      break;
    default:
      content = (
        <a
          className="nav-link"
          href={item.kind === "link" ? item.href : "#"}
          title={item.label}
          aria-label={item.label}
          onClick={item.kind === "action" ? (event) => { event.preventDefault(); item.onSelect(); } : undefined}
        >
          <ExperimentalBadge experimental={item.experimental} className="me-2">
            <FontAwesomeIcon icon={item.icon} />
          </ExperimentalBadge>
        </a>
      );
  }
  return <li className={"nav-item" + (item.active ? " active" : "")}>{content}</li>;
}
