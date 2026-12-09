import { memo, useEffect, useState } from 'react'

export const ProfileAvatar = memo(function ProfileAvatar({ user = {}, size = 40, className = '' }) {
  const email = user.email?.trim().toLowerCase() || ''
  const metadataAvatar = user.avatar_url || user.user_metadata?.avatar_url || user.user_metadata?.picture
  const [imageFailed, setImageFailed] = useState(false)
  const initials = (user.display_name?.trim()?.[0] || email[0] || '?').toUpperCase()
  useEffect(() => setImageFailed(false), [metadataAvatar])
  const image = metadataAvatar && !imageFailed ? metadataAvatar : null

  return <span
    className={className}
    role="img"
    aria-label={`${email || 'User'} profile`}
    style={{
      alignItems: 'center',
      background: '#e8eef7',
      borderRadius: '50%',
      color: '#287ce0',
      display: 'inline-flex',
      flex: '0 0 auto',
      fontSize: Math.max(12, size * 0.42),
      height: size,
      justifyContent: 'center',
      overflow: 'hidden',
      width: size,
    }}
  >
    {image
      ? <img src={image} alt="" onError={() => setImageFailed(true)} loading="lazy" decoding="async" style={{ height: '100%', objectFit: 'cover', width: '100%' }} />
      : initials}
  </span>
})
