import { useState } from "react";
import { faFileExport, faFileImport } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import type { ListWithItem } from "../../../../types/list";
import type Theme from "../../../../util/Theme";
import Button from "../../../common/buttons/Button";
import ButtonPopover from "../../../common/buttons/ButtonPopover";
import LabeledButtonGroup from "../../../common/buttons/LabeledButtonGroup";
import CustomModal from "../../../common/dialogs/CustomModal";
import ListCsvImport from "./ListCsvImport";
import { downloadListCsv, type ListCsvImporter } from "./listCsv";

interface Props {
    list: ListWithItem;
    busy: boolean;
    theme: Theme;
    onImport: ListCsvImporter;
}

export default function ListCsvActions({ list, busy, theme, onImport }: Props) {
    const [importFormKey, setImportFormKey] = useState(0);

    return (
        <LabeledButtonGroup label="CSV" theme={theme}>
            <CustomModal
                button={<FontAwesomeIcon icon={faFileImport} />}
                buttonLabel="Import CSV"
                buttonPopover="Import CSV"
                buttonDisabled={busy}
                buttonVariant="outline"
                title="Import practice records"
                theme={theme}
                size="lg"
                onOpen={() => setImportFormKey(current => current + 1)}
            >
                <ListCsvImport key={importFormKey} items={list.items} busy={busy} theme={theme} onImport={onImport} />
            </CustomModal>
            <ButtonPopover label="Export CSV" theme={theme}>
                <Button variant="outline" aria-label="Export CSV" onClick={() => downloadListCsv(list)}>
                    <FontAwesomeIcon icon={faFileExport} />
                </Button>
            </ButtonPopover>
        </LabeledButtonGroup>
    );
}
