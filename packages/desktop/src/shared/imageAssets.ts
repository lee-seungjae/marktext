// Strip only the final extension, preserving dots in the document name.
export const imageAssetDirectory = (filename: string): string => {
  const extension = filename.lastIndexOf('.')
  return (extension > 0 ? filename.slice(0, extension) : filename) + '.assets'
}
