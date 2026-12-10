import { Component, inject } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { RouterOutlet } from '@angular/router';
import { Session } from '../session';

@Component({
  standalone: true,
  imports: [RouterOutlet, ReactiveFormsModule],
  selector: 'app-home',
  templateUrl: './home.html',
})
export class Home {
  protected readonly session = inject(Session);
  protected readonly token = new FormControl(this.session.token(), {
    nonNullable: true,
  });

  protected connect(): void {
    this.session.connect(this.token.value);
  }
}
