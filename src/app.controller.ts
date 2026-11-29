import { Controller, Get } from '@nestjs/common';

@Controller()
export class AppController {
    // Health check endpoint to verify the service is running
    @Get('health')
    healthCheck(): { status: string; timestamp: string } {
        // Return status OK with the current ISO timestamp as JSON
        return { status: 'OK', timestamp: new Date().toISOString() };
    }
}
