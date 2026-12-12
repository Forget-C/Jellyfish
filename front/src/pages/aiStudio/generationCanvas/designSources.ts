export function designMediaSourcePorts(ports: string[]): string[] {
  return ports.filter(port => ['image', 'video', 'audio', 'first_frame', 'last_frame', 'key_frame', 'reference_image', 'subject_image', 'subject_video'].includes(port))
}
