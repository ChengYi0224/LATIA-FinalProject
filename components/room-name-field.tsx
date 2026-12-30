import { ROOM_NAME_MAX_LENGTH } from "@/lib/validation/room";

interface RoomNameFieldProps {
  value: string;
  placeholder: string;
  error?: string | null;
  onChange: (name: string) => void;
}

/** 建房和編輯的「房間名稱」欄位，含底下的錯誤文字。 */
export function RoomNameField({ value, placeholder, error, onChange }: RoomNameFieldProps) {
  return (
    <div>
      <label htmlFor="room-name" className="mb-1.5 block text-[13px] text-[var(--faint)]">
        房間名稱
      </label>
      <input
        id="room-name"
        type="text"
        value={value}
        maxLength={ROOM_NAME_MAX_LENGTH}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-invalid={error ? true : undefined}
        className="w-full border-0 border-b border-[var(--line-bright)] bg-transparent px-0 py-2.5 text-[20px] font-semibold text-[var(--text)] outline-none transition-colors placeholder:font-normal placeholder:text-[var(--faint)] focus:border-[var(--accent)]"
      />
      {error ? (
        <p className="mt-1.5 text-[13px] text-[var(--bad)]" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
