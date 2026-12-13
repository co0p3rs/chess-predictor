import type { ReactNode } from "react";
import {
  EditIcon,
  FirstIcon,
  FlipIcon,
  ImportExportIcon,
  LastIcon,
  NewIcon,
  NextIcon,
  PrevIcon,
  UndoIcon,
} from "./Icons";

interface GameControlsProps {
  viewPly: number;
  totalPly: number;
  onNavigate: (ply: number) => void;
  onUndo: () => void;
  onFlip: () => void;
  onReset: () => void;
  onImportExport: () => void;
  onEditDetails: () => void;
}

function ControlButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button className="icon-button" onClick={onClick} disabled={disabled} title={label} aria-label={label}>
      {children}
    </button>
  );
}

export function GameControls(props: GameControlsProps) {
  const { viewPly, totalPly, onNavigate, onUndo, onFlip, onReset, onImportExport, onEditDetails } = props;
  return (
    <div className="controls">
      <div className="control-group">
        <ControlButton label="First position (Home)" onClick={() => onNavigate(0)} disabled={viewPly === 0}>
          <FirstIcon />
        </ControlButton>
        <ControlButton label="Previous move (←)" onClick={() => onNavigate(viewPly - 1)} disabled={viewPly === 0}>
          <PrevIcon />
        </ControlButton>
        <ControlButton label="Next move (→)" onClick={() => onNavigate(viewPly + 1)} disabled={viewPly >= totalPly}>
          <NextIcon />
        </ControlButton>
        <ControlButton label="Last position (End)" onClick={() => onNavigate(totalPly)} disabled={viewPly >= totalPly}>
          <LastIcon />
        </ControlButton>
      </div>
      <div className="control-group">
        <ControlButton label="Undo last move" onClick={onUndo} disabled={totalPly === 0}>
          <UndoIcon />
        </ControlButton>
        <ControlButton label="Flip board (F)" onClick={onFlip}>
          <FlipIcon />
        </ControlButton>
        <ControlButton label="New game" onClick={onReset}>
          <NewIcon />
        </ControlButton>
        <ControlButton label="Import / export FEN or PGN" onClick={onImportExport}>
          <ImportExportIcon />
        </ControlButton>
        <ControlButton label="Game details (title, players)" onClick={onEditDetails}>
          <EditIcon />
        </ControlButton>
      </div>
    </div>
  );
}
