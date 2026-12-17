/**
 * The synagogue's name at the top of the site, and the way to another one.
 *
 * Anybody - not only a gabbai - presses the name and sees every synagogue
 * on the system, and moves to another with one more press (the user,
 * 17.12.2026). The choice is remembered on this phone or computer and put
 * in the address, as a link to a synagogue always was (community.ts), and
 * everything cached for the one before is let go: one synagogue's times
 * shown for a moment under another's name is the one mistake this site
 * cannot make.
 *
 * With one synagogue there is nothing to choose: the name is what it was,
 * the way home.
 */
import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown } from "lucide-react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { listCommunities, setCommunity, useCommunityId, writeCommunityToUrl, type Community } from "@/community/lib/community";

export function CommunityPicker({ className, children }: { className?: string; children: ReactNode }) {
  const currentId = useCommunityId();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  // Every synagogue open to the public. Not tied to the one in hand: it is the same list whichever that is,
  // and kept through a switch (which empties the rest of the cache).
  const { data: all = [] } = useQuery({ queryKey: ["all-communities"], queryFn: listCommunities, staleTime: 10 * 60_000 });

  if (all.length < 2) {
    return (
      <Link to="/community" className={className}>
        {children}
      </Link>
    );
  }

  const choose = (c: Community) => {
    setOpen(false);
    if (c.id !== currentId) {
      setCommunity(c);
      writeCommunityToUrl(c.slug);
      const list = queryClient.getQueryData(["all-communities"]);
      queryClient.clear();
      queryClient.setQueryData(["all-communities"], list);
    }
    navigate(`/community?shul=${encodeURIComponent(c.slug)}`);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(className, "group relative cursor-pointer rounded-lg")}
          aria-label="בחירת בית כנסת"
          data-testid="community-picker"
        >
          {children}
          {/* Beside the name, out of the flow: the bar keeps its height on every page, list or not. */}
          <ChevronDown className="pointer-events-none absolute -left-4 top-1/2 size-4 -translate-y-1/2 opacity-70 transition group-data-[state=open]:rotate-180" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent align="center" dir="rtl" className="w-72 p-1" data-testid="community-picker-list">
        <p className="px-3 pb-1 pt-2 text-xs text-muted-foreground">בתי הכנסת</p>
        {all.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => choose(c)}
            className={cn(
              "flex w-full items-center justify-between gap-2 rounded-md px-3 py-2.5 text-right text-sm hover:bg-accent",
              c.id === currentId && "font-bold",
            )}
            aria-current={c.id === currentId ? "true" : undefined}
          >
            <span>{c.name}</span>
            {c.id === currentId && <Check className="size-4 shrink-0 text-primary" aria-hidden />}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}
