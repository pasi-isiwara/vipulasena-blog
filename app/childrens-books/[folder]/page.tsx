import { createFolderRoute } from '@/lib/folder-route';

const route = createFolderRoute('kids');

export const generateMetadata = route.generateMetadata;
export default route.Page;
