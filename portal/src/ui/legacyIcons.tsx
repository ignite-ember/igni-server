/**
 * Stand-ins for the octicons the not-yet-rewritten pages name, drawn with
 * the kit's Icon. Each goes when its last page moves to `<Icon name>`.
 */

import type { ComponentType } from 'react'

import { Icon as KitIcon, type IconName } from './Icon'

interface GlyphProps {
  size?: number
  className?: string
  fill?: string
  'aria-label'?: string
}

export type Icon = ComponentType<GlyphProps>

function make(name: IconName): Icon {
  const Glyph = ({ size = 16, className, 'aria-label': label }: GlyphProps) =>
    label ? (
      <span role="img" aria-label={label} className={className} style={{ display: 'inline-flex' }}>
        <KitIcon name={name} size={size} />
      </span>
    ) : (
      <KitIcon name={name} size={size} className={className} />
    )
  Glyph.displayName = `Icon(${name})`
  return Glyph
}

export const AppsIcon = make('grid')
export const ArrowDownIcon = make('arrowDown')
export const ArrowLeftIcon = make('arrowLeft')
export const ArrowUpIcon = make('arrowUp')
export const CheckCircleIcon = make('check')
export const CheckIcon = make('check')
export const ChevronRightIcon = make('chevronRight')
export const CircleSlashIcon = make('slash')
export const CopilotIcon = make('sparkle')
export const CopyIcon = make('copy')
export const CpuIcon = make('monitor')
export const DiffAddedIcon = make('plus')
export const DotFillIcon = make('dot')
export const FileCodeIcon = make('docCheck')
export const KebabHorizontalIcon = make('more')
export const LawIcon = make('scale')
export const OrganizationIcon = make('building')
export const PackageIcon = make('box')
export const PencilIcon = make('pencil')
export const PersonAddIcon = make('person')
export const PlayIcon = make('play')
export const PlugIcon = make('plug')
export const PlusIcon = make('plus')
export const ScreenFullIcon = make('expand')
export const ScreenNormalIcon = make('collapse')
export const ServerIcon = make('puzzle')
export const ShieldCheckIcon = make('shield')
export const ShieldIcon = make('shield')
export const ShieldLockIcon = make('lock')
export const SlidersIcon = make('gauge')
export const TerminalIcon = make('terminal')
export const TrashIcon = make('trash')
export const TriangleDownIcon = make('chevronDown')
export const TypographyIcon = make('pencil')
export const UploadIcon = make('upload')
export const WorkflowIcon = make('clockSync')
