import { Dialog } from "@base-ui/react/dialog";
import type { ReactNode } from "react";
import "./Panel.css";

type Props = { open: boolean; title: ReactNode; close: () => void; children: ReactNode };

export function Panel({ open, title, close, children }: Props) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="Panel-backdrop" />
        <Dialog.Popup className="Panel-popup">
          <div className="Panel-head">
            <Dialog.Title className="Panel-title">{title}</Dialog.Title>
            <Dialog.Close className="Panel-close">Close</Dialog.Close>
          </div>
          {children}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
