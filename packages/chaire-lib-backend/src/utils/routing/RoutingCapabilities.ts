import type { RoutingEngineCapabilities } from 'chaire-lib-common/lib/services/routing/RoutingService';
import osrmProcessManager from '../processManagers/OSRMProcessManager';
import osrmService from '../osrm/OSRMService';
import valhallaService from '../valhalla/ValhallaService';

export const getAvailableRoutingCapabilities = async (): Promise<RoutingEngineCapabilities[]> => {
    const osrmModes = await osrmProcessManager.availableRoutingModes();
    const capabilities: RoutingEngineCapabilities[] = [];

    if (osrmModes.length > 0) {
        capabilities.push({
            engine: 'osrm',
            modes: osrmModes,
            methods: osrmService.getSupportedCalculations()
        });
    }

    const valhallaModes = valhallaService.getAvailableRoutingModes();
    if (valhallaModes.length > 0) {
        capabilities.push({
            engine: 'valhalla',
            modes: valhallaModes,
            methods: valhallaService.getSupportedCalculations()
        });
    }

    return capabilities;
};
