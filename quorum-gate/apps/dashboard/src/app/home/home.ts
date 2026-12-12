import { Component, inject } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import {
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from '@angular/router';
import { LucideServer, LucideSettings2 } from '@lucide/angular';
import { Session } from '../session';

@Component({
  standalone: true,
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    ReactiveFormsModule,
    LucideServer,
    LucideSettings2,
  ],
  selector: 'app-home',
  templateUrl: './home.html',
})
export class Home {
  protected readonly session = inject(Session);
  protected readonly router = inject(Router);
  protected readonly token = new FormControl(this.session.token(), {
    nonNullable: true,
  });

  protected connect(): void {
    this.session.connect(this.token.value);
  }
}
