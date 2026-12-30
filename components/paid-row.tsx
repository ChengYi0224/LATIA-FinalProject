import { CheckBox } from "@/components/check-box";
import { ListRow } from "@/components/list";

interface PaidRowProps {
  name: string;
  paid: boolean;
  /** 勾起來之後寫在名字旁邊的字，例如「已收到」。 */
  label: string;
  values: string[];
  onToggle: () => void;
}

/** 名單上勾誰付過錢，整列都可以點。 */
export function PaidRow({ name, paid, label, values, onToggle }: PaidRowProps) {
  return (
    <ListRow
      lead={<CheckBox checked={paid} paid />}
      name={name}
      tag={paid ? label : undefined}
      tagTone="ok"
      values={values}
      role="checkbox"
      checked={paid}
      // 金額也要唸出來，不然會被這個標籤蓋掉
      ariaLabel={`${name} ${label} ${values.join(" ")}`}
      dim={paid}
      onClick={onToggle}
    />
  );
}
