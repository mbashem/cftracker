import { useId, useState } from "react";
import ConfirmCancelButtons from "../../../common/buttons/ConfirmCancelButtons";
import Form from "../../../common/forms/Form";
import DateTimeInput from "../../../common/forms/Input/DateTimeInput";
import Input from "../../../common/forms/Input/Input";
import Textarea from "../../../common/forms/Input/Textarea";
import { RATING_CONSTANTS } from "../../../../util/cf";
import { formatCompactSolvedOn, MAX_ACTIVE_SECONDS, MAX_NOTES_LENGTH } from "../practiceFields";

const FIELD_LABELS = { notes: "Notes", solvedOn: "Solved on", timeSpent: "Active time", myRating: "My rating" };

interface Props {
    field: keyof typeof FIELD_LABELS;
    problemId: string;
    value?: string | null;
    busy: boolean;
    save: (value: string) => Promise<void>;
}

/** Edits one practice field and keeps its draft local until save. */
export default function PracticeFieldCell({ field, problemId, value, busy, save }: Props) {
    const errorId = useId();
    const [showDateInput, setShowDateInput] = useState(false);
    const [draft, setDraft] = useState<string>();
    const [error, setError] = useState<string>();
    const changed = draft !== undefined && draft !== (value ?? "");
    const fieldLabel = FIELD_LABELS[field];
    const label = `${fieldLabel} for ${problemId}`;
    const actionLabel = `${fieldLabel.toLowerCase()} for ${problemId}`;

    /** Discards the draft and closes the date editor. */
    function cancel() {
        setDraft(undefined);
        setError(undefined);
        setShowDateInput(false);
    }

    /** Saves a changed field and retains the draft on failure. */
    async function submit() {
        if (!changed || busy) return;
        setError(undefined);
        try {
            await save(draft);
            setDraft(undefined);
            setShowDateInput(false);
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : "Could not save this field.");
        }
    }

    const control = {
        "aria-label": label,
        "aria-invalid": error !== undefined,
        "aria-describedby": error === undefined ? undefined : errorId,
        compact: true,
        value: draft ?? value ?? "",
        readOnly: busy,
        onValueChange: (value: string) => {
            setDraft(value);
            setError(undefined);
        },
    };
    const dateLabel = field === "solvedOn" && control.value ? formatCompactSolvedOn(control.value) : "dd/mm/yy hh:mm";

    return (
        <Form onSubmit={submit} onKeyDown={event => {
            if (event.key === "Escape" && !busy) cancel();
        }}>
            {field === "notes" && <Textarea {...control} rows={3} autoGrow placeholder="Add notes" />}
            {field === "solvedOn" && (
                <DateTimeInput
                    {...control}
                    label={label}
                    displayValue={dateLabel.replace(" ", "\n")}
                    expanded={showDateInput}
                    onExpand={() => setShowDateInput(true)}
                    step="any"
                    title="Local date and time"
                />
            )}
            {field === "timeSpent" && (
                <Input {...control} type="number" inputMode="numeric" min={0} max={Math.floor(MAX_ACTIVE_SECONDS / 60)} step={1} placeholder="Minutes" />
            )}
            {field === "myRating" && (
                <Input {...control} type="number" inputMode="numeric" min={RATING_CONSTANTS.min} max={RATING_CONSTANTS.max}
                    step={RATING_CONSTANTS.interval} placeholder="—" />
            )}
            {(changed || showDateInput) && (
                <div className="d-flex align-items-center mt-1">
                    {field === "notes" && changed && <small className="theme-text-muted me-auto">{[...draft].length}/{MAX_NOTES_LENGTH}</small>}
                    <ConfirmCancelButtons
                        label={`Save or cancel ${actionLabel}`}
                        confirm={{ label: `Save ${actionLabel}`, type: "submit", disabled: busy || !changed }}
                        cancel={{ label: `Cancel ${actionLabel}`, onClick: cancel, disabled: busy }}
                    />
                </div>
            )}
            {error && <small id={errorId} role="alert" className="theme-text-danger d-block mt-1">{error}</small>}
        </Form>
    );
}
