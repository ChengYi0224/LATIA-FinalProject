"use client";

import { copyText } from "@/components/copyable";
import { PopoverItem } from "@/components/popover";
import { useToast } from "@/components/toast";

/** 「⋯」選單裡的「複製連結」，複製給大家的房間連結。 */
export function CopyLinkItem({ code, closeMenu }: { code: string; closeMenu: () => void }) {
  const { showToast } = useToast();

  const handleCopy = async () => {
    closeMenu();
    const ok = await copyText(`${window.location.origin}/r/${code}`);
    showToast(ok ? "已複製" : "複製失敗");
  };

  return <PopoverItem onClick={() => void handleCopy()}>複製連結</PopoverItem>;
}
