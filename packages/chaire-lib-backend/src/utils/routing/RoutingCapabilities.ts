import type { RoutingEngineCapabilities } from 'chaire-lib-common/lib/services/routing/RoutingService';
import osrmProcessManager from '../processManagers/OSRMProcessManager';
import osrmService from '../osrm/OSRMService';
import valhallaService from '../valhalla/ValhallaService';

/**
 * Discovers and reports the available routing engines (for instance OSRM and Valhalla)
 * and reports on which routing modes they offer and the supported methods (route, isochrone, table, etc.)
 */
export const getAvailableRoutingCapabilities = async (): Promise<RoutingEngineCapabilities[]> => {
    const osrmModesPromise = Promise.resolve()
        .then(() => osrmProcessManager.availableRoutingModes())
        .catch((error) => {
            console.warn('OSRM availability discovery failed; treating OSRM as unavailable', error);
            return [];
        });
    const capabilities: RoutingEngineCapabilities[] = [];

    const valhallaModes = valhallaService.getAvailableRoutingModes();
    const valhallaAvailabilityPromise = Promise.all(
        valhallaModes.map(async (mode) => {
            try {
                return await valhallaService.isAvailable(mode);
            } catch (error) {
                console.warn(
                    `Valhalla availability probe failed for mode "${mode}"; treating it as unavailable`,
                    error
                );
                return false;
            }
        })
    );

    const [osrmModes, valhallaAvailability] = await Promise.all([osrmModesPromise, valhallaAvailabilityPromise]);

    if (osrmModes.length > 0) {
        capabilities.push({
            engine: 'osrm',
            modes: osrmModes,
            methods: osrmService.getSupportedCalculations()
        });
    }

    const availableValhallaModes = valhallaModes.filter((_mode, index) => valhallaAvailability[index]);
    if (availableValhallaModes.length > 0) {
        capabilities.push({
            engine: 'valhalla',
            modes: availableValhallaModes,
            methods: valhallaService.getSupportedCalculations()
        });
    }

    return capabilities;
};
