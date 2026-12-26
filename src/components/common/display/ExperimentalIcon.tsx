import { faFlask } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import "./ExperimentalIcon.css";

export default function ExperimentalIcon() {
    return (
        <span className="experimental-icon" title="Experimental" aria-hidden="true">
            <FontAwesomeIcon icon={faFlask} />
        </span>
    );
}
