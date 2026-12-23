'use client'
import { DeskPanel } from '@/components/room/desk-panel'
import { WishContent } from '@/components/room/wish-content'

export default function WishesPage() {
  return (
    <DeskPanel className="mx-auto mt-[clamp(20px,3vw,44px)] w-[min(100%,980px)]">
      <WishContent />
    </DeskPanel>
  )
}
